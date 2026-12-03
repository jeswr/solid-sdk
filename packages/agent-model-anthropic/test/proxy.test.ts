// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-model)
import { describe, expect, it, vi } from "vitest";
import {
  createMemoryRateLimitStore,
  createMemorySpendStore,
  createModelProxy,
  type FetchTransport,
  type ModelProxyConfig,
} from "../src/proxy.js";
import { deferred, sseResponse } from "./fixtures.js";

const secret = "mock-project-key";
const origin = "https://errand.example";
const endpoint = "https://proxy.example/api/model";
const upstream = "https://upstream.example/v1/messages";
const model = "configured-model";
const usage = { input_tokens: 2, output_tokens: 3 };
const payload = { model, max_tokens: 40, messages: [{ role: "user", content: "Hello." }] };
const allowedTool = { name: "look", input_schema: { type: "object" } };
const message = { content: [{ type: "text", text: "Done." }], stop_reason: "end_turn", usage };
const prices = {
  [model]: { input: 1_000_000, output: 2_000_000, cacheRead: 500_000, cacheWrite: 3_000_000 },
};

function request(body: unknown = payload, extra: HeadersInit = {}, url = endpoint) {
  const headers = new Headers({
    origin,
    "content-type": "application/json",
    "x-client-ip": "192.0.2.10",
  });
  for (const [key, value] of new Headers(extra)) headers.set(key, value);
  return new Request(url, { method: "POST", body: JSON.stringify(body), headers });
}

function fixture(overrides: Partial<ModelProxyConfig> = {}) {
  const transport = vi.fn<FetchTransport>().mockImplementation(async () => Response.json(message));
  const rateStore = createMemoryRateLimitStore();
  const spendStore = createMemorySpendStore();
  const proxy = createModelProxy({
    apiKey: secret,
    allowedOrigins: [origin],
    allowedModels: [model],
    maxTokensCap: 64,
    maxToolsPerRequest: 1,
    maxBodyBytes: 2048,
    rateLimit: { store: rateStore, windowMs: 60_000, maxRequests: 20, ipHeader: "x-client-ip" },
    spend: { store: spendStore, dailyCapMicroDollars: 1_000_000, prices },
    upstream,
    anthropicVersion: "2023-06-01",
    fetch: transport,
    ...overrides,
  });
  return { proxy, transport };
}

describe("createModelProxy admission", () => {
  it.each([
    "https://errand.example.evil",
    "http://errand.example",
    "null",
    "",
  ])("rejects non-exact origins (%s) without granting CORS", async (untrustedOrigin) => {
    const { proxy, transport } = fixture();
    const response = await proxy(request(payload, { origin: untrustedOrigin }));
    expect(response.status).toBe(403);
    expect(response.headers.has("access-control-allow-origin")).toBe(false);
    expect(transport).not.toHaveBeenCalled();
  });

  it("rejects a missing origin", async () => {
    const { proxy, transport } = fixture();
    const req = request();
    req.headers.delete("origin");
    expect((await proxy(req)).status).toBe(403);
    expect(transport).not.toHaveBeenCalled();
  });

  it("accepts only allowed preflight methods and headers", async () => {
    const { proxy, transport } = fixture();
    const preflight = (originHeader: string, method: string, headers: string) =>
      new Request(endpoint, {
        method: "OPTIONS",
        headers: {
          origin: originHeader,
          "access-control-request-method": method,
          "access-control-request-headers": headers,
        },
      });
    const response = await proxy(preflight(origin, "POST", "Content-Type, Authorization"));
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe(origin);
    expect(response.headers.get("access-control-allow-methods")).toBe("POST");
    expect(response.headers.get("access-control-allow-headers")).toBe(
      "content-type, authorization",
    );
    expect(response.headers.get("vary")).toContain("Access-Control-Request-Headers");
    expect((await proxy(preflight(origin, "GET", "content-type"))).status).toBe(403);
    expect((await proxy(preflight(origin, "POST", "x-api-key"))).status).toBe(403);
    expect((await proxy(preflight("https://evil.example", "POST", "content-type"))).status).toBe(
      403,
    );
    expect(transport).not.toHaveBeenCalled();
  });

  it("only admits POST at the configured path", async () => {
    const { proxy, transport } = fixture({ path: "/messages" });
    const wrongMethod = await proxy(
      new Request("https://proxy.example/messages", { headers: { origin } }),
    );
    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.headers.get("allow")).toContain("POST");
    expect((await proxy(request())).status).toBe(404);
    expect(transport).not.toHaveBeenCalled();
    expect((await proxy(request(payload, {}, "https://proxy.example/messages"))).status).toBe(200);
    expect(transport).toHaveBeenCalledOnce();
  });

  it("rejects disallowed models and invalid max_tokens", async () => {
    const { proxy, transport } = fixture();
    expect((await proxy(request({ ...payload, model: "another-model" }))).status).toBe(403);
    for (const maxTokens of [0, -1, 1.5, "40", undefined]) {
      expect((await proxy(request({ ...payload, max_tokens: maxTokens }))).status).toBe(400);
    }
    expect(transport).not.toHaveBeenCalled();
  });

  it("rejects tool counts above the cap and server-side tools outside the price table", async () => {
    const { proxy, transport } = fixture();
    expect(
      (
        await proxy(
          request({ ...payload, tools: [allowedTool, { ...allowedTool, name: "second" }] }),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await proxy(
          request({ ...payload, tools: [{ ...allowedTool, type: "web_search_20250305" }] }),
        )
      ).status,
    ).toBe(400);
    expect(transport).not.toHaveBeenCalled();
    expect((await proxy(request({ ...payload, tools: [allowedTool] }))).status).toBe(200);
    expect(transport).toHaveBeenCalledOnce();
  });

  it("counts actual UTF-8 bytes despite a forged or missing Content-Length", async () => {
    const { proxy, transport } = fixture({ maxBodyBytes: 130 });
    const large = { ...payload, messages: [{ role: "user", content: "☕".repeat(15) }] };
    expect(JSON.stringify(large).length).toBeLessThan(130);
    expect((await proxy(request(large))).status).toBe(413);
    expect((await proxy(request(large, { "content-length": "1" }))).status).toBe(413);
    expect(transport).not.toHaveBeenCalled();
    expect((await proxy(request())).status).toBe(200);
  });

  it("rejects malformed or non-JSON input before using the project key", async () => {
    const { proxy, transport } = fixture();
    expect(
      (
        await proxy(
          new Request(endpoint, {
            method: "POST",
            headers: { origin, "content-type": "application/json" },
            body: "{bad",
          }),
        )
      ).status,
    ).toBe(400);
    expect((await proxy(request(null))).status).toBe(400);
    expect((await proxy(request({ ...payload, stream: "true" }))).status).toBe(400);
    expect((await proxy(request(payload, { "content-type": "text/plain" }))).status).toBe(415);
    expect(transport).not.toHaveBeenCalled();
  });

  it("forwards only the permitted fields, clamps tokens, and replaces all incoming headers", async () => {
    const { proxy, transport } = fixture();
    transport.mockResolvedValueOnce(Response.json(message, { headers: { "x-internal": secret } }));
    const body = {
      ...payload,
      max_tokens: 1000,
      system: "Only propose.",
      tools: [allowedTool],
      tool_choice: { type: "auto" },
      stream: false,
      temperature: 0,
      stop_sequences: ["!"],
      metadata: { user_id: "local" },
      apiKey: "fake",
      thinking: { type: "enabled" },
      cache_control: { type: "ephemeral" },
      upstream: "https://attacker.example",
    };
    const response = await proxy(
      request(body, {
        authorization: "Bearer browser-token",
        "x-api-key": "fake",
        "anthropic-version": "bogus",
        "anthropic-beta": "bogus",
        cookie: "browser=secret",
      }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe(origin);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.has("x-internal")).toBe(false);
    expect(await response.json()).toEqual(message);
    expect(transport).toHaveBeenCalledOnce();
    const call = transport.mock.calls[0];
    expect(call?.[0]).toBe(upstream);
    expect(call?.[1]).toMatchObject({ method: "POST", redirect: "error" });
    expect(Object.fromEntries(new Headers(call?.[1]?.headers))).toEqual({
      "x-api-key": secret,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    });
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({
      ...payload,
      max_tokens: 64,
      system: "Only propose.",
      tools: [allowedTool],
      tool_choice: { type: "auto" },
      stream: false,
      temperature: 0,
      stop_sequences: ["!"],
      metadata: { user_id: "local" },
    });
  });

  it("uses the first client IP and a hashed session, and enforces the IP limit across token rotation", async () => {
    const hit = vi.fn(createMemoryRateLimitStore().hit);
    const { proxy, transport } = fixture({
      rateLimit: {
        store: { hit },
        windowMs: 60_000,
        maxRequests: 3,
        sessionMaxRequests: 1,
        ipHeader: "x-client-ip",
      },
    });
    const send = (ip: string, token: string) =>
      proxy(request(payload, { "x-client-ip": ip, authorization: `Bearer ${token}` }));
    expect((await send("192.0.2.10, 192.0.2.1", "test-session-token")).status).toBe(200);
    expect((await send("192.0.2.10, 192.0.2.2", "test-session-token")).status).toBe(429);
    expect((await send("192.0.2.10, 192.0.2.3", "new-token")).status).toBe(200);
    expect((await send("192.0.2.10, 192.0.2.4", "another-token")).status).toBe(429);
    expect((await send("192.0.2.11, 192.0.2.3", "test-session-token")).status).toBe(200);
    expect(hit.mock.calls[0]).toEqual(['["192.0.2.10"]', 60_000]);
    expect(hit.mock.calls[1]?.[0]).toMatch(/^\["192\.0\.2\.10","[a-f0-9]{64}"\]$/);
    expect(transport).toHaveBeenCalledTimes(3);
  });

  it("fails closed when the rate limit store is unavailable", async () => {
    const { proxy, transport } = fixture({
      rateLimit: {
        store: {
          hit: async () => {
            throw new Error(secret);
          },
        },
        windowMs: 60_000,
        maxRequests: 2,
      },
    });
    const response = await proxy(request());
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain(secret);
    expect(transport).not.toHaveBeenCalled();
  });

  it("expires memory rate windows from the first hit", async () => {
    let now = 100;
    const store = createMemoryRateLimitStore(() => now);
    expect(await store.hit("ip", 50)).toBe(1);
    now = 149;
    expect(await store.hit("ip", 50)).toBe(2);
    now = 150;
    expect(await store.hit("ip", 50)).toBe(1);
  });
});

describe("createModelProxy accounting and upstream isolation", () => {
  it("charges actual usage and refuses new requests when the UTC daily cap is reached", async () => {
    let now = new Date("2026-12-03T23:59:59Z");
    const add = vi.fn(createMemorySpendStore().add);
    const { proxy, transport } = fixture({
      now: () => now,
      spend: { store: { add }, prices, dailyCapMicroDollars: 8 },
    });
    expect((await proxy(request())).status).toBe(200);
    expect((await proxy(request())).status).toBe(429);
    expect(add.mock.calls).toEqual([
      ["2026-12-03", 0],
      ["2026-12-03", 8],
      ["2026-12-03", 0],
    ]);
    expect(transport).toHaveBeenCalledOnce();
    now = new Date("2026-12-04T00:00:00Z");
    expect((await proxy(request())).status).toBe(200);
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("forwards SSE and charges cumulative final output and cached input exactly once", async () => {
    const add = vi.fn(createMemorySpendStore().add);
    const { proxy, transport } = fixture({
      spend: { store: { add }, prices, dailyCapMicroDollars: 24 },
    });
    transport.mockResolvedValueOnce(
      sseResponse([
        {
          type: "message_start",
          message: {
            content: [],
            usage: {
              input_tokens: 2,
              output_tokens: 0,
              cache_creation_input_tokens: 4,
              cache_read_input_tokens: 4,
            },
          },
        },
        { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Café" } },
        { type: "content_block_stop", index: 0 },
        { type: "message_delta", delta: {}, usage: { input_tokens: null, output_tokens: 2 } },
        { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 4 } },
        { type: "message_stop" },
      ]),
    );
    const response = await proxy(request({ ...payload, stream: true }));
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    expect(await response.text()).toContain("Café");
    expect(add.mock.calls.map(([, amount]) => amount)).toEqual([0, 24]);
    expect((await proxy(request())).status).toBe(429);
    expect(transport).toHaveBeenCalledOnce();
  });

  it("still collects upstream usage when a streaming client disconnects", async () => {
    const add = vi.fn(createMemorySpendStore().add);
    const { proxy, transport } = fixture({
      spend: { store: { add }, prices, dailyCapMicroDollars: 8 },
    });
    transport.mockResolvedValueOnce(
      sseResponse([
        { type: "message_start", message: { usage: { input_tokens: 2 } } },
        { type: "message_delta", usage: { output_tokens: 3 } },
        { type: "message_stop" },
      ]),
    );
    const read = (await proxy(request({ ...payload, stream: true }))).body?.getReader();
    expect((await read?.read())?.done).toBe(false);
    await read?.cancel();
    expect(add.mock.calls.map(([, amount]) => amount)).toEqual([0, 8]);
    expect((await proxy(request())).status).toBe(429);
    expect(transport).toHaveBeenCalledOnce();
  });

  it("meters a streaming response even if the caller delays reading the body", async () => {
    const charged = deferred<number>();
    const store = createMemorySpendStore();
    const { proxy, transport } = fixture({
      spend: {
        prices,
        dailyCapMicroDollars: 8,
        store: {
          async add(day, amount) {
            const total = await store.add(day, amount);
            if (amount > 0) charged.resolve(total);
            return total;
          },
        },
      },
    });
    transport.mockResolvedValueOnce(
      sseResponse([
        { type: "message_start", message: { usage: { input_tokens: 2 } } },
        { type: "message_delta", usage: { output_tokens: 3 } },
        { type: "message_stop" },
      ]),
    );
    const response = await proxy(request({ ...payload, stream: true }));
    await expect(charged.promise).resolves.toBe(8);
    expect((await proxy(request())).status).toBe(429);
    expect(await response.text()).toContain("event: message_stop");
    expect(transport).toHaveBeenCalledOnce();
  });

  it("fails closed when usage cannot be metered", async () => {
    const { proxy, transport } = fixture();
    transport.mockResolvedValueOnce(
      Response.json({ ...message, usage: { ...usage, output_tokens: -1 } }),
    );
    expect((await proxy(request())).status).toBe(502);
    expect((await proxy(request())).status).toBe(429);
    expect(transport).toHaveBeenCalledOnce();
  });

  it("fails closed for a truncated stream even if it reported partial usage", async () => {
    const { proxy, transport } = fixture();
    transport.mockResolvedValueOnce(
      sseResponse([
        { type: "message_start", message: { usage: { input_tokens: 2, output_tokens: 0 } } },
        { type: "message_delta", usage: { output_tokens: 1 } },
      ]),
    );
    const response = await proxy(request({ ...payload, stream: true }));
    expect(await response.text()).toContain("event: error");
    expect((await proxy(request())).status).toBe(429);
    expect(transport).toHaveBeenCalledOnce();
  });

  it("fails closed on spend store read or write failure", async () => {
    for (const failOnRead of [true, false]) {
      const add = vi.fn(async (_day: string, amount: number) => {
        if ((amount === 0) === failOnRead) throw new Error(secret);
        return 0;
      });
      const { proxy, transport } = fixture({
        spend: { store: { add }, prices, dailyCapMicroDollars: 8 },
      });
      const response = await proxy(request());
      expect(response.status).toBe(503);
      expect(await response.text()).not.toContain(secret);
      expect((await proxy(request())).status).toBe(503);
      expect(transport).toHaveBeenCalledTimes(failOnRead ? 0 : 1);
    }
  });

  it.each([
    400, 401, 429, 500, 529,
  ])("maps upstream %d without forwarding headers or body", async (status) => {
    const { proxy, transport } = fixture();
    transport.mockResolvedValueOnce(
      new Response(`private upstream error: ${secret}`, {
        status,
        headers: { "x-internal": secret, "set-cookie": secret, "retry-after": "123" },
      }),
    );
    const response = await proxy(request());
    expect(response.status).toBe(status);
    expect(response.headers.has("retry-after")).toBe(false);
    expect(response.headers.has("set-cookie")).toBe(false);
    expect(response.headers.get("access-control-allow-origin")).toBe(origin);
    expect(await response.json()).toEqual({ error: "Model upstream rejected the request." });
  });

  it("maps upstream redirects and exceptions without leaking the key", async () => {
    const { proxy, transport } = fixture();
    transport.mockResolvedValueOnce(
      new Response(null, { status: 307, headers: { location: "https://evil.example" } }),
    );
    transport.mockRejectedValueOnce(new Error(secret));
    for (let index = 0; index < 2; index++) {
      const response = await proxy(request());
      expect(response.status).toBe(502);
      expect(response.headers.has("location")).toBe(false);
      expect(await response.text()).not.toContain(secret);
    }
  });

  it("drops success payloads that reflect the project key, including escaped JSON", async () => {
    const { proxy, transport } = fixture();
    transport.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ ...message, content: [{ type: "text", text: secret }] }).replace(
          "mock",
          "\\u006dock",
        ),
        { headers: { "content-type": "application/json" } },
      ),
    );
    const response = await proxy(request());
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain(secret);
  });

  it("filters upstream SSE errors and success events reflecting a key across text deltas", async () => {
    const fixtureA = fixture();
    fixtureA.transport.mockResolvedValueOnce(
      sseResponse([{ type: "error", error: { type: "overloaded_error", message: secret } }]),
    );
    const errorBody = await (await fixtureA.proxy(request({ ...payload, stream: true }))).text();
    expect(errorBody).toContain("event: error");
    expect(errorBody).not.toContain(secret);
    expect(errorBody).not.toContain("overloaded_error");

    const fixtureB = fixture();
    const cut = 9;
    fixtureB.transport.mockResolvedValueOnce(
      sseResponse([
        { type: "message_start", message: { usage } },
        { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
        {
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: secret.slice(0, cut) },
        },
        {
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: secret.slice(cut) },
        },
        { type: "message_delta", usage },
        { type: "message_stop" },
      ]),
    );
    const reflectedBody = await (
      await fixtureB.proxy(request({ ...payload, stream: true }))
    ).text();
    expect(reflectedBody).toContain("event: error");
    expect(reflectedBody).not.toContain(secret.slice(cut));
  });

  it("rejects unsafe proxy configuration with a generic error", () => {
    expect(() => fixture({ apiKey: `${secret}\n` })).toThrow(
      /^Invalid model proxy configuration\.$/,
    );
    expect(() => fixture({ allowedModels: ["unpriced"] })).toThrow(
      /^Invalid model proxy configuration\.$/,
    );
  });
});
