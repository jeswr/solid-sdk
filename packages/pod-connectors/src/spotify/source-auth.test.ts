// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.1-Sol
import { describe, expect, it, vi } from "vitest";
import { createSpotifySourceAuth } from "./source-auth.js";

const API = "https://api.spotify.com/v1/me/tracks";
const TOKEN = "https://accounts.spotify.com/api/token";
const token = { accessToken: "fixture-old", refreshToken: "fixture-refresh", tokenType: "Bearer" };
const response = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status });

describe("Spotify PKCE SourceAuth", () => {
  it("refreshes once after 401, retries with the new token and retains rotated tokens in memory", async () => {
    const onToken = vi.fn();
    const transport = vi.fn<typeof fetch>(async (input, init) => {
      if (String(input) === TOKEN) {
        const body = new URLSearchParams(String(init?.body));
        expect(Object.fromEntries(body)).toEqual({
          client_id: "fixture-client",
          grant_type: "refresh_token",
          refresh_token: "fixture-refresh",
        });
        expect(new Headers(init?.headers).has("authorization")).toBe(false);
        expect(init?.redirect).toBe("manual");
        return response(200, {
          access_token: "fixture-new",
          refresh_token: "fixture-rotated",
          expires_in: 3600,
        });
      }
      expect(new Headers(init?.headers).get("authorization")).toMatch(/^Bearer fixture-(old|new)$/);
      return response(
        new Headers(init?.headers).get("authorization") === "Bearer fixture-old" ? 401 : 200,
      );
    });
    const auth = createSpotifySourceAuth({
      clientId: "fixture-client",
      token,
      fetch: transport,
      onToken,
    });
    expect((await auth.fetch(API)).status).toBe(200);
    expect((await auth.fetch(API)).status).toBe(200);
    expect(transport.mock.calls.filter(([url]) => url === TOKEN)).toHaveLength(1);
    expect(onToken).toHaveBeenCalledWith(
      expect.objectContaining({ accessToken: "fixture-new", refreshToken: "fixture-rotated" }),
    );
    expect(token.accessToken).toBe("fixture-old");
  });

  it("coalesces concurrent 401s and retains the old refresh token when not rotated", async () => {
    const onToken = vi.fn();
    const transport = vi.fn<typeof fetch>(async (input, init) => {
      if (String(input) === TOKEN) return response(200, { access_token: "fixture-new" });
      return response(
        new Headers(init?.headers).get("authorization") === "Bearer fixture-old" ? 401 : 200,
      );
    });
    const auth = createSpotifySourceAuth({
      clientId: "fixture-client",
      token,
      fetch: transport,
      onToken,
    });
    expect(
      (await Promise.all([auth.fetch(API), auth.fetch(API)])).map((res) => res.status),
    ).toEqual([200, 200]);
    expect(transport.mock.calls.filter(([url]) => url === TOKEN)).toHaveLength(1);
    expect(onToken.mock.calls[0]?.[0].refreshToken).toBe("fixture-refresh");
  });

  it("does not loop when the refreshed credential is also rejected", async () => {
    const transport = vi.fn<typeof fetch>(async (input) =>
      String(input) === TOKEN ? response(200, { access_token: "fixture-new" }) : response(401),
    );
    const auth = createSpotifySourceAuth({ clientId: "fixture-client", token, fetch: transport });
    expect((await auth.fetch(API)).status).toBe(401);
    expect(transport).toHaveBeenCalledTimes(3);
  });

  it.each([
    400,
    500,
    "missing",
    "empty",
    "null",
    "invalid-json",
    "empty-body",
  ])("fails closed on refresh failure %s", async (failure) => {
    const onToken = vi.fn();
    const transport = vi.fn<typeof fetch>(async (input) => {
      if (String(input) !== TOKEN) return response(401);
      if (typeof failure === "number")
        return response(failure, { error_description: "fixture-sensitive" });
      if (failure === "invalid-json") return new Response("{");
      if (failure === "empty-body") return new Response(null);
      return response(
        200,
        failure === "missing" ? {} : failure === "null" ? null : { access_token: " " },
      );
    });
    const auth = createSpotifySourceAuth({
      clientId: "fixture-client",
      token,
      fetch: transport,
      onToken,
    });
    await expect(auth.fetch(API)).rejects.toMatchObject({
      name: "IntegrationAuthError",
      adapterId: "spotify",
      reason: "exchange-failed",
    });
    expect(onToken).not.toHaveBeenCalled();
  });

  it.each([true, false])("caps refresh responses at 64 KiB (declared: %s)", async (declared) => {
    const cap = 64 * 1024;
    const bytes = new TextEncoder().encode(
      JSON.stringify({ access_token: "fixture-new" }).padEnd(cap + 1, " "),
    );
    const cancel = vi.fn();
    let offset = 0;
    const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => {
      if (offset >= bytes.byteLength) return controller.close();
      controller.enqueue(bytes.subarray(offset, offset + 1024));
      offset += 1024;
    });
    const oversized = new Response(new ReadableStream({ pull, cancel }, { highWaterMark: 0 }), {
      headers: declared ? { "content-length": String(bytes.byteLength) } : undefined,
    });
    const onToken = vi.fn();
    const transport = vi.fn<typeof fetch>(async (input) =>
      String(input) === TOKEN ? oversized : response(401),
    );
    const auth = createSpotifySourceAuth({
      clientId: "fixture-client",
      token,
      fetch: transport,
      onToken,
    });
    await expect(auth.fetch(API)).rejects.toMatchObject({
      name: "IntegrationAuthError",
      adapterId: "spotify",
      reason: "exchange-failed",
      cause: { name: "ResponseTooLargeError", message: expect.stringContaining("too large") },
    });
    expect(cancel).toHaveBeenCalledOnce();
    expect(pull).toHaveBeenCalledTimes(declared ? 0 : cap / 1024 + 1);
    expect(transport).toHaveBeenCalledTimes(2);
    expect(onToken).not.toHaveBeenCalled();
    expect(token.accessToken).toBe("fixture-old");
  });

  it("accepts a refresh response at exactly 64 KiB", async () => {
    const onToken = vi.fn();
    const transport = vi.fn<typeof fetch>(async (input, init) => {
      if (String(input) === TOKEN)
        return new Response(JSON.stringify({ access_token: "fixture-new" }).padEnd(64 * 1024, " "));
      return response(
        new Headers(init?.headers).get("authorization") === "Bearer fixture-old" ? 401 : 200,
      );
    });
    const auth = createSpotifySourceAuth({
      clientId: "fixture-client",
      token,
      fetch: transport,
      onToken,
    });
    expect((await auth.fetch(API)).status).toBe(200);
    expect(onToken).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ accessToken: "fixture-new" }),
    );
  });

  it("requires a refresh token and never retries mutating calls", async () => {
    const transport = vi.fn<typeof fetch>(async () => response(401));
    const auth = createSpotifySourceAuth({
      clientId: "fixture-client",
      token: { accessToken: "fixture-old", tokenType: "Bearer" },
      fetch: transport,
    });
    await expect(auth.fetch(API)).rejects.toMatchObject({ reason: "not-configured" });
    expect((await auth.fetch(new Request(API, { method: "POST" }))).status).toBe(401);
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("confines credentials to the API and refuses API and token redirects", async () => {
    const transport = vi.fn<typeof fetch>(async () => response(200));
    const auth = createSpotifySourceAuth({ clientId: "fixture-client", token, fetch: transport });
    for (const url of [
      "https://evil.test/v1/me/tracks",
      "http://api.spotify.com/v1/me/tracks",
      TOKEN,
      "https://user:pass@api.spotify.com/v1/me/tracks",
    ])
      await expect(auth.fetch(url)).rejects.toThrow();
    expect(transport).not.toHaveBeenCalled();
    for (const tokenRedirect of [false, true]) {
      const redirectTransport = vi.fn<typeof fetch>(async (input) => {
        if (tokenRedirect && String(input) !== TOKEN) return response(401);
        return new Response(null, { status: 302, headers: { location: "https://evil.test/" } });
      });
      const redirectAuth = createSpotifySourceAuth({
        clientId: "fixture-client",
        token,
        fetch: redirectTransport,
      });
      await expect(redirectAuth.fetch(API)).rejects.toThrow();
      expect(redirectTransport.mock.calls.every(([, init]) => init?.redirect === "manual")).toBe(
        true,
      );
    }
  });
});

it("forwards the effective source signal to requests; the refresh has its own signal", async () => {
  const caller = new AbortController();
  const seen: (AbortSignal | null | undefined)[] = [];
  const transport = vi.fn<typeof fetch>(async (_input, init) => {
    seen.push(init?.signal);
    if (seen.length === 1) return new Response(null, { status: 401 });
    if (seen.length === 2) return Response.json({ access_token: "fresh" });
    return Response.json({ ok: true });
  });
  const auth = createSpotifySourceAuth({ clientId: "client", token, fetch: transport });
  await auth.fetch(new Request("https://api.spotify.com/v1/me", { signal: AbortSignal.abort() }), {
    signal: caller.signal,
  });
  expect(seen).toHaveLength(3);
  expect(seen[0]).toBe(caller.signal);
  expect(seen[2]).toBe(caller.signal);
  // The shared refresh is not bound to any one caller's signal.
  expect(seen[1]).toBeInstanceOf(AbortSignal);
  expect(seen[1]).not.toBe(caller.signal);
});

describe("Spotify shared refresh cancellation", () => {
  /** Answers 401 to the old token, holds the refresh until released (abort still rejects). */
  function held() {
    const release = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    let refreshSignal: AbortSignal | undefined;
    const transport = vi.fn<typeof fetch>(async (input, init) => {
      if (String(input) === TOKEN) {
        refreshSignal = init?.signal ?? undefined;
        started.resolve();
        await Promise.race([
          release.promise,
          new Promise<never>((_resolve, reject) =>
            init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), {
              once: true,
            }),
          ),
        ]);
        return response(200, { access_token: "fixture-new", expires_in: 3600 });
      }
      const authorization = new Headers(init?.headers).get("authorization");
      return authorization === "Bearer fixture-new" ? response(200, { ok: true }) : response(401);
    });
    const onToken = vi.fn();
    const auth = createSpotifySourceAuth({
      clientId: "fixture-client",
      token,
      fetch: transport,
      onToken,
    });
    const refreshes = () => transport.mock.calls.filter(([input]) => String(input) === TOKEN);
    /** Waits for the second request's 401, then lets its handler join the shared refresh. */
    const joined = async () => {
      await vi.waitFor(() =>
        expect(transport.mock.calls.filter(([input]) => String(input) === API)).toHaveLength(2),
      );
      await new Promise((resolve) => setTimeout(resolve, 5));
    };
    return {
      auth,
      transport,
      onToken,
      refreshes,
      joined,
      started: started.promise,
      release: release.resolve,
      aborted: () => refreshSignal?.aborted === true,
    };
  }

  it("keeps serving the other waiters when the first waiter cancels", async () => {
    const h = held();
    const first = new AbortController();
    const second = new AbortController();
    const one = h.auth.fetch(API, { signal: first.signal });
    await h.started;
    const two = h.auth.fetch(API, { signal: second.signal });
    await h.joined();
    first.abort(new Error("first left"));
    await expect(one).rejects.toThrow("first left");
    expect(h.aborted()).toBe(false);
    h.release();
    expect((await two).status).toBe(200);
    expect(h.refreshes()).toHaveLength(1);
    expect(h.onToken).toHaveBeenCalledOnce();
  });

  it("aborts the refresh once every waiter has cancelled, and starts afresh later", async () => {
    const h = held();
    const first = new AbortController();
    const second = new AbortController();
    const one = h.auth.fetch(API, { signal: first.signal });
    await h.started;
    const two = h.auth.fetch(API, { signal: second.signal });
    await h.joined();
    first.abort(new Error("first left"));
    await expect(one).rejects.toThrow("first left");
    expect(h.aborted()).toBe(false);
    second.abort(new Error("second left"));
    await expect(two).rejects.toThrow("second left");
    await vi.waitFor(() => expect(h.aborted()).toBe(true));
    // The abandoned refresh published no token.
    expect(h.onToken).not.toHaveBeenCalled();
    h.release();
    expect((await h.auth.fetch(API)).status).toBe(200);
    expect(h.refreshes()).toHaveLength(2);
    expect(h.onToken).toHaveBeenCalledOnce();
  });

  it("keeps the refresh running for a waiter without a signal", async () => {
    const h = held();
    const first = new AbortController();
    const one = h.auth.fetch(API, { signal: first.signal });
    await h.started;
    const two = h.auth.fetch(API);
    await h.joined();
    first.abort(new Error("first left"));
    await expect(one).rejects.toThrow("first left");
    expect(h.aborted()).toBe(false);
    h.release();
    expect((await two).status).toBe(200);
  });
});

// AUTHORED-BY Claude Fable 5.2
describe("Spotify refresh bookkeeping", () => {
  const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

  it("retries a late 401 with the token another request already refreshed, without a second refresh", async () => {
    const slow = Promise.withResolvers<Response>();
    let apiCalls = 0;
    const transport = vi.fn<typeof fetch>(async (input, init) => {
      if (String(input) === TOKEN) return response(200, { access_token: "fixture-new" });
      const authorization = new Headers(init?.headers).get("authorization");
      if (authorization === "Bearer fixture-new") return response(200, { ok: true });
      // The first request's rejection arrives only after the second one has refreshed.
      return ++apiCalls === 1 ? slow.promise : response(401);
    });
    const auth = createSpotifySourceAuth({ clientId: "fixture-client", token, fetch: transport });
    const late = auth.fetch(API);
    expect((await auth.fetch(API)).status).toBe(200);
    slow.resolve(response(401));
    expect((await late).status).toBe(200);
    expect(transport.mock.calls.filter(([url]) => String(url) === TOKEN)).toHaveLength(1);
  });

  it("keeps a newer refresh joinable when an abandoned one settles late", async () => {
    const refreshes: PromiseWithResolvers<Response>[] = [];
    const transport = vi.fn<typeof fetch>(async (input, init) => {
      if (String(input) === TOKEN) {
        // This transport ignores cancellation, so an abandoned refresh settles on its own time.
        const pending = Promise.withResolvers<Response>();
        refreshes.push(pending);
        return pending.promise;
      }
      const authorization = new Headers(init?.headers).get("authorization");
      return authorization === "Bearer fixture-new" ? response(200, { ok: true }) : response(401);
    });
    const onToken = vi.fn();
    const auth = createSpotifySourceAuth({
      clientId: "fixture-client",
      token,
      fetch: transport,
      onToken,
    });
    const first = new AbortController();
    const abandoned = auth.fetch(API, { signal: first.signal });
    await vi.waitFor(() => expect(refreshes).toHaveLength(1));
    await settled();
    first.abort(new Error("first left"));
    await expect(abandoned).rejects.toThrow("first left");
    const second = auth.fetch(API);
    await vi.waitFor(() => expect(refreshes).toHaveLength(2));
    // The abandoned refresh fails late; it must not clear the refresh now in progress.
    refreshes[0]?.resolve(response(500));
    await settled();
    const third = auth.fetch(API);
    await settled();
    expect(refreshes).toHaveLength(2);
    refreshes[1]?.resolve(response(200, { access_token: "fixture-new" }));
    expect((await Promise.all([second, third])).map((res) => res.status)).toEqual([200, 200]);
    expect(refreshes).toHaveLength(2);
    expect(onToken).toHaveBeenCalledOnce();
  });
  it.each([
    ["answers", "headers"],
    ["finishes its body", "body"],
  ] as const)("ignores an abandoned refresh that %s after a newer one stored its token", async (_name, late) => {
    const refreshes: PromiseWithResolvers<Response>[] = [];
    const sent: { url: string; authorization: string | null; refreshToken: string | null }[] = [];
    const transport = vi.fn<typeof fetch>(async (input, init) => {
      const authorization = new Headers(init?.headers).get("authorization");
      const refreshToken =
        String(input) === TOKEN
          ? new URLSearchParams(String(init?.body)).get("refresh_token")
          : null;
      sent.push({ url: String(input), authorization, refreshToken });
      if (String(input) === TOKEN) {
        // This transport ignores cancellation, so an abandoned refresh settles on its own time.
        const pending = Promise.withResolvers<Response>();
        refreshes.push(pending);
        return pending.promise;
      }
      return refused.has(String(authorization)) ? response(401) : response(200, { ok: true });
    });
    const refused = new Set(["Bearer fixture-old"]);
    const onToken = vi.fn();
    const auth = createSpotifySourceAuth({
      clientId: "fixture-client",
      token,
      fetch: transport,
      onToken,
    });
    const stale = { access_token: "fixture-at1", refresh_token: "fixture-rt1" };
    let finishBody = () => {};
    const first = new AbortController();
    const abandoned = auth.fetch(API, { signal: first.signal });
    await vi.waitFor(() => expect(refreshes).toHaveLength(1));
    if (late === "body") {
      // The answer arrives in time; its body is still being read when the refresh is abandoned.
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          finishBody = () => {
            controller.enqueue(new TextEncoder().encode(JSON.stringify(stale)));
            controller.close();
          };
        },
      });
      refreshes[0]?.resolve(new Response(body, { status: 200 }));
    }
    await settled();
    first.abort(new Error("first left"));
    await expect(abandoned).rejects.toThrow("first left");
    const second = auth.fetch(API);
    await vi.waitFor(() => expect(refreshes).toHaveLength(2));
    refreshes[1]?.resolve(
      response(200, { access_token: "fixture-at2", refresh_token: "fixture-rt2" }),
    );
    expect((await second).status).toBe(200);
    expect(onToken).toHaveBeenCalledOnce();
    // The abandoned refresh now succeeds with tokens the provider has since rotated away.
    if (late === "body") finishBody();
    else refreshes[0]?.resolve(response(200, stale));
    await settled();
    expect(onToken).toHaveBeenCalledOnce();
    expect(onToken).toHaveBeenLastCalledWith(
      expect.objectContaining({ accessToken: "fixture-at2", refreshToken: "fixture-rt2" }),
    );
    // Requests still carry the newer access token, and the next refresh its refresh token.
    expect((await auth.fetch(API)).status).toBe(200);
    expect(sent.at(-1)?.authorization).toBe("Bearer fixture-at2");
    refused.add("Bearer fixture-at2");
    const third = auth.fetch(API);
    await vi.waitFor(() => expect(refreshes).toHaveLength(3));
    expect(sent.at(-1)?.refreshToken).toBe("fixture-rt2");
    refreshes[2]?.resolve(response(200, { access_token: "fixture-at3" }));
    expect((await third).status).toBe(200);
    expect(sent.at(-1)?.authorization).toBe("Bearer fixture-at3");
    expect(sent.some(({ authorization }) => authorization === "Bearer fixture-at1")).toBe(false);
    expect(sent.some(({ refreshToken }) => refreshToken === "fixture-rt1")).toBe(false);
  });
  it("keeps a late answer to an abandoned refresh that nothing superseded", async () => {
    const refreshes: PromiseWithResolvers<Response>[] = [];
    const sent: { authorization: string | null }[] = [];
    const transport = vi.fn<typeof fetch>(async (input, init) => {
      const authorization = new Headers(init?.headers).get("authorization");
      sent.push({ authorization });
      if (String(input) === TOKEN) {
        // This transport ignores cancellation, so the provider may rotate the token regardless.
        const pending = Promise.withResolvers<Response>();
        refreshes.push(pending);
        return pending.promise;
      }
      return authorization === "Bearer fixture-old" ? response(401) : response(200, { ok: true });
    });
    const onToken = vi.fn();
    const auth = createSpotifySourceAuth({
      clientId: "fixture-client",
      token,
      fetch: transport,
      onToken,
    });
    const only = new AbortController();
    const abandoned = auth.fetch(API, { signal: only.signal });
    await vi.waitFor(() => expect(refreshes).toHaveLength(1));
    only.abort(new Error("only waiter left"));
    await expect(abandoned).rejects.toThrow("only waiter left");
    refreshes[0]?.resolve(
      response(200, { access_token: "fixture-at1", refresh_token: "fixture-rt1" }),
    );
    await settled();
    expect(onToken).toHaveBeenCalledOnce();
    expect(onToken).toHaveBeenLastCalledWith(
      expect.objectContaining({ accessToken: "fixture-at1", refreshToken: "fixture-rt1" }),
    );
    expect((await auth.fetch(API)).status).toBe(200);
    expect(sent.at(-1)?.authorization).toBe("Bearer fixture-at1");
    expect(refreshes).toHaveLength(1);
  });
});
