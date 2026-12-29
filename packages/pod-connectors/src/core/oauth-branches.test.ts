// AUTHORED-BY Claude Fable 5.2
/** Error, cancellation and browser-popup paths of the OAuth engine that no other suite reaches. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { spotifyAdapter } from "../spotify/adapter.js";
import type { ConnectorTokenVault } from "../vault.js";
import { IntegrationAuthError } from "./errors.js";
import {
  authorize,
  buildAuthorizationUrl,
  createOAuthSourceAuth,
  getOAuthToken,
  parseCallbackUrl,
  refreshAccessToken,
} from "./oauth.js";
import { clearAllTokens, clearToken, getToken, setToken } from "./token-store.js";
import type { OAuthAppConfig } from "./types.js";

const config: OAuthAppConfig = {
  ...(spotifyAdapter.oauth as OAuthAppConfig),
  clientId: "synthetic-client",
};
const API = "https://api.spotify.com/v1/me";
const live = { accessToken: "old", tokenType: "Bearer", refreshToken: "refresh-1" };

async function reason(operation: Promise<unknown>): Promise<unknown> {
  const error = await operation.catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(IntegrationAuthError);
  return (error as IntegrationAuthError).reason;
}
const bearer = (init?: RequestInit) => new Headers(init?.headers).get("authorization");

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("pure OAuth helpers", () => {
  it("refuses to build an authorization URL without a client id", () => {
    expect(() =>
      buildAuthorizationUrl(
        { ...config, clientId: undefined },
        { state: "s", challenge: "c", redirectUri: "https://app.test/cb" },
      ),
    ).toThrow("requires a clientId");
  });

  it("rejects a callback carrying the right state but no code", () => {
    expect(() => parseCallbackUrl("spotify", "https://app.test/cb?state=s", "s")).toThrow(
      "No authorization code returned.",
    );
  });
});

describe("refresh without a usable credential", () => {
  it("asks for reauthorisation, sending nothing, when there is no refresh token at all", async () => {
    const send = vi.fn<typeof fetch>();
    expect(await reason(refreshAccessToken("spotify", config, "", send))).toBe("reauthorise");
    expect(send).not.toHaveBeenCalled();
  });

  it("surfaces invalid_grant without a vault and makes exactly one attempt", async () => {
    const send = vi.fn<typeof fetch>(async () =>
      Response.json({ error: "invalid_grant" }, { status: 400 }),
    );
    expect(await reason(refreshAccessToken("spotify", config, "revoked", send))).toBe(
      "reauthorise",
    );
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("rethrows a vault failure that is not a vault-format error unchanged", async () => {
    const failure = new Error("store offline");
    const vault = {
      get: async () => {
        throw failure;
      },
    } as unknown as ConnectorTokenVault;
    const send = vi.fn<typeof fetch>();
    await expect(
      getOAuthToken("spotify", config, send, {
        vault,
        account: "owner",
        token: { ...live, expiresAt: 1 },
      }),
    ).rejects.toBe(failure);
    expect(send).not.toHaveBeenCalled();
  });

  it("refuses a cancelled caller before reading the vault or the network", async () => {
    const get = vi.fn();
    const send = vi.fn<typeof fetch>();
    expect(
      await reason(
        getOAuthToken("spotify", config, send, {
          vault: { get } as unknown as ConnectorTokenVault,
          account: "owner",
          signal: AbortSignal.abort(),
        }),
      ),
    ).toBe("cancelled");
    expect(get).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
});

describe("OAuth source session", () => {
  it("stops before the API request when the caller cancels during the vault presence check", async () => {
    const controller = new AbortController();
    const vault = {
      get: async () => {
        controller.abort();
        return { refreshToken: live.refreshToken, obtainedAt: 1 };
      },
    } as unknown as ConnectorTokenVault;
    const send = vi.fn<typeof fetch>();
    const session = createOAuthSourceAuth(spotifyAdapter, config, send, {
      vault,
      account: "owner",
      signal: controller.signal,
      token: live,
    });
    expect(await reason(session.fetch(API))).toBe("cancelled");
    expect(send).not.toHaveBeenCalled();
  });

  it("honours the signal carried by a Request input", async () => {
    const send = vi.fn<typeof fetch>();
    const session = createOAuthSourceAuth(spotifyAdapter, config, send, {
      account: "owner",
      token: live,
    });
    const error = await session
      .fetch(new Request(API, { signal: AbortSignal.abort() }))
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ reason: "cancelled", message: "Source request cancelled." });
    expect(send).not.toHaveBeenCalled();
  });

  it("returns a 401 for a non-GET Request untouched, without refreshing or replaying it", async () => {
    const send = vi.fn<typeof fetch>(async () => new Response(null, { status: 401 }));
    const session = createOAuthSourceAuth(spotifyAdapter, config, send, {
      account: "owner",
      token: live,
    });
    const response = await session.fetch(new Request(API, { method: "POST", body: "{}" }));
    expect(response.status).toBe(401);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("replays a late 401 with the token another request already refreshed", async () => {
    const late = Promise.withResolvers<Response>();
    const tokens: (string | null)[] = [];
    let apiCalls = 0;
    const send = vi.fn<typeof fetch>(async (input, init) => {
      if (String(input) === config.tokenEndpoint)
        return Response.json({ access_token: "new", refresh_token: "refresh-2" });
      tokens.push(bearer(init));
      apiCalls++;
      if (apiCalls === 1) return new Response(null, { status: 401 });
      if (apiCalls === 2) return late.promise;
      return Response.json({ ok: true });
    });
    const session = createOAuthSourceAuth(spotifyAdapter, config, send, {
      account: "owner",
      token: live,
    });
    const first = session.fetch(API);
    const second = session.fetch(API);
    expect((await first).status).toBe(200);
    late.resolve(new Response(null, { status: 401 }));
    expect((await second).status).toBe(200);
    expect(tokens).toEqual(["Bearer old", "Bearer old", "Bearer new", "Bearer new"]);
    const refreshes = send.mock.calls.filter(([input]) => String(input) === config.tokenEndpoint);
    expect(refreshes).toHaveLength(1);
  });

  it("revokes only the in-memory credential on disconnect when nothing is stored", async () => {
    const revocationEndpoint = "https://accounts.spotify.com/api/revoke";
    const send = vi.fn<typeof fetch>(async () => new Response(null, { status: 200 }));
    const session = createOAuthSourceAuth(spotifyAdapter, { ...config, revocationEndpoint }, send, {
      account: "owner",
      token: live,
    });
    await session.disconnect();
    expect(send).toHaveBeenCalledTimes(1);
    const [url, init] = send.mock.calls[0] as Parameters<typeof fetch>;
    expect(url).toBe(revocationEndpoint);
    expect(new URLSearchParams(String(init?.body)).get("token")).toBe(live.refreshToken);
    expect(await reason(session.fetch(API))).toBe("reauthorise");
  });
});

describe("authorize popup flow", () => {
  function browser(popup: { closed: boolean; close(): void } | null) {
    const ready = Promise.withResolvers<void>();
    const handlers: { message?: (event: unknown) => void; poll?: () => void } = {};
    const window = {
      location: { href: "https://app.test/connect", origin: "https://app.test" },
      open: vi.fn(() => popup),
      addEventListener: vi.fn((_type: string, handler: (event: unknown) => void) => {
        handlers.message = handler;
        ready.resolve();
      }),
      removeEventListener: vi.fn(),
      setInterval: vi.fn((poll: () => void) => {
        handlers.poll = poll;
        return 7;
      }),
      clearInterval: vi.fn(),
    };
    vi.stubGlobal("window", window);
    return { window, handlers, ready: ready.promise };
  }

  it("fails as not-configured without a client id, before touching the window", async () => {
    const { window } = browser(null);
    expect(await reason(authorize("spotify", { ...config, clientId: undefined }, vi.fn()))).toBe(
      "not-configured",
    );
    expect(window.open).not.toHaveBeenCalled();
  });

  it("reports a blocked popup", async () => {
    const { window } = browser(null);
    expect(await reason(authorize("spotify", config, vi.fn()))).toBe("popup-blocked");
    expect(window.addEventListener).not.toHaveBeenCalled();
  });

  it("ignores foreign and malformed messages, then exchanges the posted code", async () => {
    const popup = { closed: false, close: vi.fn() };
    const { window, handlers, ready } = browser(popup);
    const send = vi.fn<typeof fetch>(async () => Response.json({ access_token: "granted" }));
    const pending = authorize("spotify", config, send, { account: "owner" });
    await ready;
    const state = new URL(String(window.open.mock.calls[0]?.[0])).searchParams.get("state");
    const good = { type: "pod-manager-oauth", url: `https://app.test/cb?state=${state}&code=c1` };
    handlers.poll?.();
    handlers.message?.({ origin: "https://attacker.example", data: good });
    handlers.message?.({ origin: "https://app.test", data: undefined });
    handlers.message?.({ origin: "https://app.test", data: { type: "other", url: good.url } });
    handlers.message?.({ origin: "https://app.test", data: { type: good.type, url: 7 } });
    expect(popup.close).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    handlers.message?.({ origin: "https://app.test", data: good });
    expect((await pending).accessToken).toBe("granted");
    expect(popup.close).toHaveBeenCalledTimes(1);
    expect(window.removeEventListener).toHaveBeenCalledWith("message", handlers.message);
    expect(window.clearInterval).toHaveBeenCalledWith(7);
    const body = new URLSearchParams(String(send.mock.calls[0]?.[1]?.body));
    expect(body.get("code")).toBe("c1");
    expect(body.get("redirect_uri")).toBe("https://app.test/oauth-callback.html");
  });

  it("reports cancellation when the popup closes before posting a callback", async () => {
    const popup = { closed: false, close: vi.fn() };
    const { window, handlers, ready } = browser(popup);
    const send = vi.fn<typeof fetch>();
    const pending = authorize("spotify", config, send);
    await ready;
    popup.closed = true;
    handlers.poll?.();
    expect(await reason(pending)).toBe("cancelled");
    expect(window.clearInterval).toHaveBeenCalledWith(7);
    expect(send).not.toHaveBeenCalled();
  });
});

describe("legacy in-memory token store", () => {
  it("returns live tokens, evicts expired ones and clears on request", () => {
    vi.useFakeTimers({ now: 1_000 });
    setToken("a", { accessToken: "no-expiry", tokenType: "Bearer" });
    setToken("b", { accessToken: "live", tokenType: "Bearer", expiresAt: 2_000 });
    setToken("c", { accessToken: "stale", tokenType: "Bearer", expiresAt: 1_000 });
    expect(getToken("a")?.accessToken).toBe("no-expiry");
    expect(getToken("b")?.accessToken).toBe("live");
    expect(getToken("c")).toBeUndefined();
    expect(getToken("missing")).toBeUndefined();
    vi.setSystemTime(2_000);
    expect(getToken("b")).toBeUndefined();
    clearToken("a");
    expect(getToken("a")).toBeUndefined();
    setToken("d", { accessToken: "x", tokenType: "Bearer" });
    clearAllTokens();
    expect(getToken("d")).toBeUndefined();
  });
});
