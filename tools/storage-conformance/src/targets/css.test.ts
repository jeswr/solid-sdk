// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { access } from "node:fs/promises";
import { request } from "node:http";
import { createServer } from "node:net";
import { createPodAuth } from "@jeswr/pod-auth";
import { forClientCredentials } from "@jeswr/pod-auth/node";
import { createPodClient } from "@jeswr/storage-client";
import { afterEach, expect, test, vi } from "vitest";
import { cssTarget, seedCssAccount } from "./css.js";
import { memoryTarget } from "./memory.js";

const mocks = vi.hoisted(() => ({ create: vi.fn(), start: vi.fn(), stop: vi.fn() }));
vi.mock("@solid/community-server", () => ({
  AppRunner: class {
    create = mocks.create;
  },
}));
vi.mock("@jeswr/pod-auth/node", () => ({ forClientCredentials: vi.fn() }));
vi.mock("@jeswr/pod-auth", () => ({ createPodAuth: vi.fn() }));
vi.mock("node:net", () => ({ createServer: vi.fn() }));
vi.mock("@jeswr/storage-client", async (original) => ({
  ...(await original<typeof import("@jeswr/storage-client")>()),
  createPodClient: vi.fn(),
}));
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

function accountFetch() {
  return vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname.startsWith("/conformance-")) return new Response(null, { status: 401 });
    if (url.pathname === "/.account/") {
      expect(init?.headers).not.toHaveProperty("Content-Type");
      return Response.json({
        controls: {
          password: { create: "/password" },
          account: { pod: "/pod", clientCredentials: "/credentials" },
        },
      });
    }
    if (url.pathname === "/credentials")
      return Response.json({ id: "fixture-id", secret: "fixture-secret" });
    return Response.json({}, { headers: { "Set-Cookie": "session=fixture-cookie; HttpOnly" } });
  });
}

test("account seeding sends {}, follows same-origin controls and creates distinct accounts", async () => {
  const transport = accountFetch();
  const a = await seedCssAccount("http://localhost:3000/", transport);
  const b = await seedCssAccount("http://localhost:3000/", transport);
  expect(a.root).not.toBe(b.root);
  expect(a.webId).toBe(`${a.root}profile/card#me`);
  expect(a.clientId).toBe("fixture-id");
  expect(transport.mock.calls[0]?.[1]?.body).toBe("{}");
  expect(transport.mock.calls[1]?.[1]?.headers).toHaveProperty("Cookie", "session=fixture-cookie");
  expect(transport.mock.calls[3]?.[1]?.headers).toHaveProperty("Cookie", "session=fixture-cookie");
});

test("account failures do not echo credential-bearing response bodies", async () => {
  await expect(
    seedCssAccount(
      "http://localhost:3000/",
      async () => new Response("fixture-secret", { status: 500 }),
    ),
  ).rejects.toThrow("CSS account operation failed");
});

test("malformed account JSON cannot echo credentials through a JSON parse error", async () => {
  await expect(
    seedCssAccount("http://localhost:3000/", async () => new Response("fixture-secret")),
  ).rejects.toThrow("Invalid CSS account response");
});

test("account controls cannot send the session cookie to a foreign origin", async () => {
  const transport = vi.fn<typeof fetch>(async () =>
    Response.json({ controls: { password: { create: "https://foreign.example/" }, account: {} } }),
  );
  await expect(seedCssAccount("http://localhost:3000/", transport)).rejects.toThrow(
    "Foreign account control",
  );
  expect(transport).toHaveBeenCalledTimes(2);
});

test("same-origin credential-bearing controls fail before fetch can echo the URL", async () => {
  const transport = vi.fn<typeof fetch>(async () =>
    Response.json({
      controls: {
        password: { create: "http://fixture-secret@localhost:3000/password" },
        account: {},
      },
    }),
  );
  await expect(seedCssAccount("http://localhost:3000/", transport)).rejects.toThrow(
    "Credential-bearing account control",
  );
  expect(transport).toHaveBeenCalledTimes(2);
});

async function setup() {
  // CSS and its transport are mocked in this unit suite; port allocation must be too.
  const portServer = {
    once: vi.fn(),
    listen: vi.fn((_port: number, _host: string, ready: () => void) => ready()),
    address: vi.fn(() => ({ port: 31337 })),
    close: vi.fn((done: () => void) => done()),
  };
  vi.mocked(createServer).mockReturnValue(portServer as never);
  vi.stubGlobal("fetch", accountFetch());
  mocks.create.mockResolvedValue({ start: mocks.start, stop: mocks.stop });
  const logout = vi.fn();
  const authFetch = vi.fn<typeof fetch>(async () => new Response(null));
  vi.mocked(forClientCredentials).mockResolvedValue({ fetch: authFetch, logout } as never);
  const memory = await memoryTarget("solid").start();
  vi.spyOn(memory.storage, "head").mockImplementation(
    async (url) =>
      ({
        etag: '"root-acl"',
        links: new Map([["acl", [{ target: `${url}.acl`, params: {} }]]]),
      }) as never,
  );
  vi.spyOn(memory.storage, "writeRdf").mockResolvedValue({
    url: memory.root,
    etag: '"private-acl"',
    created: false,
  });
  vi.mocked(createPodClient).mockResolvedValue({
    storage: memory.storage,
    features: memory.storage.features,
    description: {} as never,
  });
  return { logout, authFetch, portServer };
}

test("starts file-backed in-process CSS, uses pod-auth credentials and removes data on stop", async () => {
  const { logout, authFetch, portServer } = await setup();
  const running = await cssTarget.start();
  const input = mocks.create.mock.calls[0]?.[0];
  expect(input.config).toBe("@css:config/file.json");
  expect(portServer.listen).toHaveBeenCalledWith(0, "127.0.0.1", expect.any(Function));
  expect(portServer.close).toHaveBeenCalledOnce();
  expect(input.shorthand.port).toBe(31337);
  expect(input.loaderProperties.moduleState.contexts).toHaveProperty(
    "https://linkedsoftwaredependencies.org/bundles/npm/@solid/community-server/^7.0.0/components/context.jsonld",
  );
  expect(forClientCredentials).toHaveBeenCalledWith(
    expect.objectContaining({
      issuer: input.shorthand.baseUrl,
      boundary: [running.root],
      allowInsecureLoopback: true,
      clientId: "fixture-id",
      clientSecret: "fixture-secret",
    }),
  );
  expect(input.shorthand.baseUrl).toBe("http://localhost:31337/");
  expect(createPodClient).toHaveBeenCalledWith(
    expect.objectContaining({ fetch: running.fetch, storage: running.root }),
  );
  expect(await running.authFetchFor(running.webId)).toBe(running.fetch);
  await expect(running.authFetchFor("https://id.example/bob#me")).rejects.toMatchObject({
    code: "unsupported",
  });
  await running.fetch(running.root);
  expect(authFetch).toHaveBeenCalledOnce();
  await access(input.shorthand.rootFilePath);
  await running.stop();
  expect(logout).toHaveBeenCalledOnce();
  expect(mocks.stop).toHaveBeenCalledOnce();
  await expect(access(input.shorthand.rootFilePath)).rejects.toThrow();
});

test.each([
  "create",
  "start",
  "account",
  "auth",
  "discovery",
  "logout",
  "stop",
])("cleans up after a %s failure", async (phase) => {
  const { logout } = await setup();
  const error = new Error("synthetic failure");
  if (phase === "create") mocks.create.mockRejectedValue(error);
  if (phase === "start") mocks.start.mockRejectedValue(error);
  if (phase === "account") vi.stubGlobal("fetch", async () => new Response(null, { status: 500 }));
  if (phase === "auth") vi.mocked(forClientCredentials).mockRejectedValue(error);
  if (phase === "discovery") vi.mocked(createPodClient).mockRejectedValue(error);
  if (phase === "logout" || phase === "stop") {
    const running = await cssTarget.start();
    if (phase === "logout") logout.mockRejectedValue(error);
    else mocks.stop.mockRejectedValue(error);
    await expect(running.stop()).rejects.toThrow(error);
  } else await expect(cssTarget.start()).rejects.toThrow();
  const directory = mocks.create.mock.calls[0]?.[0].shorthand.rootFilePath;
  await expect(access(directory)).rejects.toThrow();
  expect(mocks.stop).toHaveBeenCalledTimes(phase === "create" ? 0 : 1);
  expect(logout).toHaveBeenCalledTimes(["discovery", "logout", "stop"].includes(phase) ? 1 : 0);
});

test.each([
  "success",
  "logout",
  "stop",
])("shares concurrent and repeated cleanup after %s", async (phase) => {
  const { logout } = await setup();
  const running = await cssTarget.start();
  const directory = mocks.create.mock.calls[0]?.[0].shorthand.rootFilePath;
  const error = new Error("synthetic cleanup failure");
  const pending = Promise.withResolvers<void>();
  logout.mockReturnValue(pending.promise);
  if (phase === "stop") mocks.stop.mockRejectedValue(error);

  const first = running.stop();
  const second = running.stop();
  expect(second).toBe(first);
  expect(logout).toHaveBeenCalledOnce();
  expect(mocks.stop).not.toHaveBeenCalled();
  if (phase === "logout") pending.reject(error);
  else pending.resolve();

  if (phase === "success") await Promise.all([first, second]);
  else {
    await expect(first).rejects.toThrow(error);
    await expect(second).rejects.toThrow(error);
  }
  const repeated = running.stop();
  expect(repeated).toBe(first);
  if (phase === "success") await repeated;
  else await expect(repeated).rejects.toThrow(error);
  expect(logout).toHaveBeenCalledOnce();
  expect(mocks.stop).toHaveBeenCalledOnce();
  await expect(access(directory)).rejects.toThrow();
});

// AUTHORED-BY Claude Fable 5.2
test("a second account authenticates as a different principal, confined to the owner's pod", async () => {
  const { logout } = await setup();
  const running = await cssTarget.start();
  const friend = running.secondIdentity?.webId as string;
  expect(friend).toMatch(/^http:\/\/localhost:31337\/conformance-.+\/profile\/card#me$/);
  expect(friend).not.toBe(running.webId);
  expect(forClientCredentials).toHaveBeenCalledTimes(1);
  const friendFetch = vi.fn<typeof fetch>();
  const friendLogout = vi.fn();
  vi.mocked(forClientCredentials).mockResolvedValue({
    fetch: friendFetch,
    logout: friendLogout,
  } as never);
  expect(await running.authFetchFor(friend)).toBe(friendFetch);
  expect(await running.authFetchFor(friend)).toBe(friendFetch);
  expect(forClientCredentials).toHaveBeenCalledTimes(2);
  expect(vi.mocked(forClientCredentials).mock.calls[1]?.[0]).toMatchObject({
    issuer: "http://localhost:31337/",
    boundary: [running.root],
    allowInsecureLoopback: true,
  });
  expect(running.allowInsecureLoopback).toBe(true);
  expect(running.outboundNetwork).toBe(true);
  expect(running.claims.liveUpdates).toMatchObject({
    state: "available",
    detail: { endpoint: "http://localhost:31337/.notifications/WebSocketChannel2023/" },
  });
  await running.stop();
  expect(logout).toHaveBeenCalledOnce();
  expect(friendLogout).toHaveBeenCalledOnce();
});

test("a failed second sign-in is reported to the caller and does not block cleanup", async () => {
  const { logout } = await setup();
  const running = await cssTarget.start();
  vi.mocked(forClientCredentials).mockRejectedValue(new Error("invalid_client"));
  await expect(running.authFetchFor(running.secondIdentity?.webId as string)).rejects.toThrow(
    "invalid_client",
  );
  await running.stop();
  expect(logout).toHaveBeenCalledOnce();
});

test.each([
  ["unreachable", async () => Promise.reject(new TypeError("fetch failed"))],
  ["refused", async () => new Response(null, { status: 403 })],
] as const)("an %s notifications context marks the target as offline", async (_label, answer) => {
  await setup();
  const account = globalThis.fetch;
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).startsWith("https://www.w3.org/") ? answer() : account(input, init),
  );
  const running = await cssTarget.start();
  expect(running.outboundNetwork).toBe(false);
  await running.stop();
});

test("the sign-in fixture counts credentials per host and opens PodAuth over one profile", async () => {
  await setup();
  const pristine = globalThis.fetch;
  const running = await cssTarget.start();
  const fixture = running.auth;
  if (!fixture) throw new Error("Missing CSS auth fixture");
  expect(fixture.protectedUrl).toBe(running.root);
  expect(fixture.expected).toEqual({ webId: running.webId, protocol: "solid-oidc" });
  const pod = new URL(running.root).origin;
  const foreign = new URL(fixture.foreignUrl);
  expect(foreign.origin).not.toBe(pod);

  // The foreign host challenges like a pod and records any credential it is sent.
  const knock = (headers: Record<string, string>) =>
    new Promise<number>((resolve, reject) => {
      request(foreign, { headers }, (response) => {
        response.resume();
        resolve(response.statusCode ?? 0);
      })
        .on("error", reject)
        .end();
    });
  expect(await knock({})).toBe(401);
  expect(fixture.credentialed(foreign.origin)).toBe(0);
  expect(await knock({ Authorization: "DPoP token" })).toBe(401);
  expect(await knock({ DPoP: "proof" })).toBe(401);
  expect(fixture.credentialed(foreign.origin)).toBe(2);

  const undo = fixture.install();
  expect(globalThis.fetch).not.toBe(pristine);
  await fetch(running.root);
  await fetch(`${running.root}a`, { headers: { Authorization: "DPoP token" } });
  await fetch(`${running.root}b`, { headers: { DPoP: "proof" } });
  await fetch("http://other.example/", { headers: { Authorization: "Bearer x" } });
  expect(fixture.credentialed(pod)).toBe(2);
  undo();
  expect(globalThis.fetch).toBe(pristine);
  await fixture.anonymous(running.root);
  expect(vi.mocked(pristine).mock.lastCall?.[1]).toMatchObject({ redirect: "error" });

  const auth = { marker: true };
  vi.mocked(createPodAuth).mockReturnValue(auth as never);
  const profile = fixture.profile();
  expect(profile.open()).toBe(auth);
  expect(profile.open()).toBe(auth);
  const [first, second] = vi.mocked(createPodAuth).mock.calls.map(([options]) => options);
  expect(first).toMatchObject({
    clientId: { dynamicRegistration: true },
    redirectUri: "http://localhost:31337/conformance-callback",
    allowInsecureLoopback: true,
    boundary: { roots: [running.root], automatic: false },
  });
  // Reloads share the profile's session stores; another profile does not.
  expect(second?.storage).toBe(first?.storage);
  fixture.profile().open();
  expect(vi.mocked(createPodAuth).mock.lastCall?.[0].storage).not.toBe(first?.storage);
  expect(await first?.ui.getWebId()).toBe(running.webId);
  expect(profile.interactions()).toBe(0);
  // The UI driver runs on the pristine transport; an already-consented session redirects back.
  vi.mocked(pristine).mockResolvedValue(
    new Response(null, {
      status: 302,
      headers: { location: "http://localhost:31337/conformance-callback?code=c" },
    }),
  );
  expect(
    await first?.ui.getCode(
      new URL("http://localhost:31337/.oidc/auth"),
      new AbortController().signal,
    ),
  ).toBe("http://localhost:31337/conformance-callback?code=c");
  expect(profile.interactions()).toBe(1);
  await running.stop();
  await expect(knock({})).rejects.toThrow();
});
