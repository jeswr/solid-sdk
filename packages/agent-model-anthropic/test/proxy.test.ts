// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-model)
import { describe, expect, it, vi } from "vitest";
import {
  createMemoryRateLimitStore,
  createMemorySpendStore,
  createModelProxy,
  type FetchTransport,
  type ModelProxyConfig,
} from "../src/proxy.js";
import { deferred, sonnetToolTurn, sseFrame, sseResponse } from "./fixtures.js";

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
  const waitUntil = vi.fn<(promise: Promise<void>) => void>();
  const rateStore = createMemoryRateLimitStore();
  const spendStore = createMemorySpendStore();
  const proxy = createModelProxy({
    apiKey: secret,
    allowedOrigins: [origin],
    allowedModels: [model],
    maxTokensCap: 64,
    maxInFlight: 10,
    allowInMemoryStores: true,
    waitUntil,
    maxToolsPerRequest: 1,
    maxBodyBytes: 2048,
    rateLimit: { store: rateStore, windowMs: 60_000, maxRequests: 20, ipHeader: "x-client-ip" },
    spend: { store: spendStore, dailyCapMicroDollars: 1_000_000, prices },
    upstream,
    anthropicVersion: "2023-06-01",
    fetch: transport,
    ...overrides,
  });
  return {
    proxy,
    transport,
    waitUntil,
    spendConfig: { store: spendStore, dailyCapMicroDollars: 1_000_000, prices },
  };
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

  it.each([
    { type: "image", source: { type: "url", url: "https://example.com/large" } },
    { type: "document", source: { type: "file", file_id: "file-123" } },
    { type: "document", source: { type: "base64", data: "JVBERg==" } },
    { type: "server_tool_use", id: "one", name: "web_search", input: {} },
    { type: "web_search_tool_result", tool_use_id: "one", content: [] },
    { type: "text", text: "Hello", source: {} },
    { type: "text", text: "Hello", cache_control: { type: "ephemeral", ttl: "1h" } },
    { type: "tool_result", tool_use_id: "one", content: [{ type: "image", source: {} }] },
    {
      type: "tool_result",
      tool_use_id: "one",
      content: [{ type: "text", text: "hello", source: {} }],
    },
    { type: "tool_result", tool_use_id: "one", content: { type: "text", text: "hello" } },
  ])("rejects unsupported or non-inline message content %j", async (block) => {
    const { proxy, transport } = fixture();
    const body = { ...payload, messages: [{ role: "user", content: [block] }] };
    expect((await proxy(request(body))).status).toBe(400);
    expect(transport).not.toHaveBeenCalled();
  });

  it.each([
    { system: [{ type: "document", source: { type: "file", file_id: "file-123" } }] },
    { system: [{ type: "text", text: "hello", source: {} }] },
    { system: [{ type: "text", text: "hello", cache_control: { type: "ephemeral", ttl: "1h" } }] },
    { tools: [{ ...allowedTool, cache_control: { type: "ephemeral", ttl: "1h" } }] },
    { tools: [{ ...allowedTool, source: { type: "file", file_id: "file-123" } }] },
    { cache_control: { type: "ephemeral", ttl: "1h" } },
  ])("rejects external sources and extended cache TTLs outside messages %j", async (override) => {
    const { proxy, transport } = fixture();
    expect((await proxy(request({ ...payload, ...override }))).status).toBe(400);
    expect(transport).not.toHaveBeenCalled();
  });

  it("admits inline custom tool turns and default five-minute cache control", async () => {
    const { proxy, transport } = fixture();
    const cache = { type: "ephemeral" };
    const body = {
      ...payload,
      system: [{ type: "text", text: "system", cache_control: cache }],
      tools: [{ ...allowedTool, cache_control: { ...cache, ttl: "5m" } }],
      messages: [
        { role: "user", content: "Run" },
        {
          role: "assistant",
          content: [
            { type: "text", text: "Calling the tool." },
            { type: "tool_use", id: "one", name: "look", input: { source: "ordinary argument" } },
            { type: "tool_use", id: "two", name: "look", input: {} },
          ],
        },
        {
          role: "user",
          content: [
            { type: "tool_result", tool_use_id: "one", content: "first result" },
            {
              type: "tool_result",
              tool_use_id: "two",
              content: [{ type: "text", text: "second result" }],
              is_error: true,
            },
          ],
        },
      ],
    };
    expect((await proxy(request(body))).status).toBe(200);
    expect(JSON.parse(String(transport.mock.calls[0]?.[1].body))).toEqual(body);
  });

  it("admits the pinned model's two-turn tool exchange with thinking blocks echoed unchanged", async () => {
    const { proxy, transport } = fixture({ maxBodyBytes: 8192 });
    const body = {
      ...payload,
      tools: [allowedTool],
      messages: [
        { role: "user", content: "Find a sticker." },
        { role: "assistant", content: sonnetToolTurn },
        {
          role: "user",
          content: [{ type: "tool_result", tool_use_id: "toolu_01", content: "sticker" }],
        },
      ],
    };
    expect((await proxy(request(body))).status).toBe(200);
    expect(JSON.parse(String(transport.mock.calls[0]?.[1].body))).toEqual(body);
  });

  const signed = { type: "thinking", thinking: "", signature: "sig" };
  const assistantWith = (...content: unknown[]) => ({
    messages: [
      { role: "user", content: "Run" },
      { role: "assistant", content },
    ],
  });
  it.each([
    { messages: [{ role: "user", content: [signed] }] },
    { messages: [{ role: "user", content: [{ type: "redacted_thinking", data: "x" }] }] },
    assistantWith({ type: "thinking", thinking: "" }),
    assistantWith({ ...signed, signature: "" }),
    assistantWith({ ...signed, signature: 1 }),
    assistantWith({ ...signed, thinking: null }),
    assistantWith({ ...signed, extra: true }),
    assistantWith({ ...signed, cache_control: { type: "ephemeral" } }),
    assistantWith({ ...signed, signature: "s".repeat(32 * 1024 + 1) }),
    assistantWith({ ...signed, thinking: "t".repeat(32 * 1024 + 1) }),
    assistantWith({ type: "redacted_thinking" }),
    assistantWith({ type: "redacted_thinking", data: "" }),
    assistantWith({ type: "redacted_thinking", data: "x", signature: "y" }),
    assistantWith({ type: "redacted_thinking", data: "d".repeat(32 * 1024 + 1) }),
  ])("rejects malformed or misplaced thinking blocks before spending (%#)", async (override) => {
    const store = trackedStore();
    const { proxy, transport } = fixture({
      maxBodyBytes: 128 * 1024,
      spend: { store, prices, dailyCapMicroDollars: 8_000_000 },
    });
    expect((await proxy(request({ ...payload, ...override }))).status).toBe(400);
    expect(store.reserve).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
  });

  it("sets server-owned thinking and effort for the model and ignores the caller's", async () => {
    const store = trackedStore();
    const { proxy, transport } = fixture({
      maxBodyBytes: 8192,
      modelParams: { [model]: { thinking: { type: "between_tools" }, effort: "high" } },
      spend: { store, prices, dailyCapMicroDollars: 1_000_000 },
    });
    const body = {
      ...payload,
      thinking: { type: "adaptive", display: "summarized" },
      output_config: { effort: "max", format: { type: "json_schema" } },
    };
    expect((await proxy(request(body))).status).toBe(200);
    const sent = String(transport.mock.calls[0]?.[1].body);
    expect(JSON.parse(sent)).toEqual({
      ...payload,
      thinking: { type: "between_tools" },
      output_config: { effort: "high" },
    });
    // The reservation prices the body actually sent upstream, server fields included.
    expect(reserved(store)).toBe((new TextEncoder().encode(sent).byteLength + 1024) * 3 + 64 * 2);
  });

  it.each([
    { other: { thinking: { type: "between_tools" } } },
    { [model]: { thinking: { type: "disabled" } } },
    { [model]: { thinking: { type: "between_tools" }, effort: "max" } },
    { [model]: { effort: "extreme" } },
    { [model]: { thinking: { type: "adaptive", display: "summarized" } } },
    { [model]: { extra: true } },
  ])("rejects invalid server-owned model parameters (%j)", (modelParams) => {
    expect(() => fixture({ modelParams } as unknown as Partial<ModelProxyConfig>)).toThrow(
      /^Invalid model proxy configuration\.$/,
    );
  });

  it.each([
    { tool_choice: null },
    { tool_choice: "auto" },
    { tool_choice: { type: "invalid" } },
    { tool_choice: { type: "none", name: "look" } },
    { tool_choice: { type: "auto", disable_parallel_tool_use: "yes" } },
    { tool_choice: { type: "tool" } },
    { tool_choice: { type: "tool", name: "missing" } },
    { tool_choice: { type: "tool", name: "look", extra: true } },
    // The pinned models reject forced tool use with a 400; refuse it before spending.
    { tool_choice: { type: "any" } },
    { tool_choice: { type: "tool", name: "look" } },
    { tool_choice: { type: "any" }, tools: [] },
    { tool_choice: { type: "tool", name: "look" }, tools: undefined },
    { metadata: [] },
    { metadata: { user_id: 1 } },
    { metadata: { user_id: "local", extra: "field" } },
    { metadata: { user_id: "a".repeat(257) } },
    { stop_sequences: "stop" },
    { stop_sequences: [1] },
    { stop_sequences: [""] },
    { stop_sequences: ["a".repeat(257)] },
    { stop_sequences: Array.from({ length: 17 }, (_, index) => String(index)) },
  ])("rejects invalid optional Messages fields before spending (%j)", async (override) => {
    const store = trackedStore();
    const { proxy, transport } = fixture({
      spend: { store, prices, dailyCapMicroDollars: 8_000 },
    });
    expect((await proxy(request({ ...payload, tools: [allowedTool], ...override }))).status).toBe(
      400,
    );
    expect(store.reserve).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
  });

  it.each([
    { type: "auto", disable_parallel_tool_use: false },
    { type: "auto" },
    { type: "none" },
  ])("forwards valid optional Messages fields with tool choice %j", async (toolChoice) => {
    const { proxy, transport } = fixture({ maxBodyBytes: 8192 });
    const body = {
      ...payload,
      tools: [allowedTool],
      tool_choice: toolChoice,
      metadata: { user_id: "a".repeat(256) },
      stop_sequences: Array.from({ length: 16 }, (_, index) => String(index).padEnd(256, "!")),
    };
    expect((await proxy(request(body))).status).toBe(200);
    expect(JSON.parse(String(transport.mock.calls[0]?.[1].body))).toEqual(body);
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

  it("requires an explicit ingress IP header and never falls back to x-forwarded-for", async () => {
    const store = createMemoryRateLimitStore();
    const limit = { store, windowMs: 60_000, maxRequests: 1, ipHeader: "" };
    expect(() => fixture({ rateLimit: limit })).toThrow("Invalid model proxy configuration.");
    const { proxy, transport } = fixture({
      rateLimit: { ...limit, ipHeader: "x-vercel-forwarded-for" },
    });
    expect((await proxy(request(payload, { "x-forwarded-for": "192.0.2.100" }))).status).toBe(200);
    expect((await proxy(request(payload, { "x-forwarded-for": "192.0.2.101" }))).status).toBe(429);
    expect(transport).toHaveBeenCalledOnce();
  });

  it("shares rate limits across IPv6 addresses and spellings within a /64", async () => {
    const { proxy, transport } = fixture({
      rateLimit: {
        store: createMemoryRateLimitStore(),
        windowMs: 60_000,
        maxRequests: 1,
        ipHeader: "x-client-ip",
      },
    });
    const send = (ip: string) => proxy(request(payload, { "x-client-ip": ip }));
    expect((await send("2001:0DB8:0000:0001::100")).status).toBe(200);
    expect((await send("2001:db8:0:1:abcd::2")).status).toBe(429);
    expect((await send("2001:db8:0:2::1")).status).toBe(200);
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("shares native and IPv4-mapped addresses without grouping distinct IPv4 clients", async () => {
    const { proxy, transport } = fixture({
      rateLimit: {
        store: createMemoryRateLimitStore(),
        windowMs: 60_000,
        maxRequests: 1,
        ipHeader: "x-client-ip",
        ipv6PrefixLimit: 1,
      },
    });
    const send = (ip: string) => proxy(request(payload, { "x-client-ip": ip }));
    expect((await send("192.0.2.10")).status).toBe(200);
    expect((await send("::ffff:192.0.2.10")).status).toBe(429);
    expect((await send("0:0:0:0:0:FFFF:C000:020a")).status).toBe(429);
    expect((await send("::ffff:192.0.2.11")).status).toBe(200);
    expect((await send("192.0.2.11")).status).toBe(429);
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("applies the optional IPv6 /48 limit across /64s in addition to the /64 limit", async () => {
    const { proxy, transport } = fixture({
      rateLimit: {
        store: createMemoryRateLimitStore(),
        windowMs: 60_000,
        maxRequests: 1,
        ipHeader: "x-client-ip",
        ipv6PrefixLimit: 2,
      },
    });
    const send = (ip: string) => proxy(request(payload, { "x-client-ip": ip }));
    expect((await send("2001:db8:aaaa:1::1")).status).toBe(200);
    expect((await send("2001:db8:aaaa:1::2")).status).toBe(429);
    expect((await send("2001:0DB8:AAAA:2::1")).status).toBe(200);
    expect((await send("2001:db8:aaaa:3::1")).status).toBe(429);
    expect((await send("2001:db8:bbbb:1::1")).status).toBe(200);
    expect(transport).toHaveBeenCalledTimes(3);
  });

  it("enforces both IPv6 limits at the Vercel example's thresholds", async () => {
    const { proxy, transport } = fixture({
      rateLimit: {
        store: createMemoryRateLimitStore(),
        windowMs: 60_000,
        maxRequests: 20,
        ipHeader: "x-vercel-forwarded-for",
        ipv6PrefixLimit: 100,
      },
    });
    const send = (ip: string) => proxy(request(payload, { "x-vercel-forwarded-for": ip }));
    for (let prefix = 1; prefix <= 5; prefix++) {
      for (let request = 0; request < 20; request++)
        expect((await send(`2001:db8:aaaa:${prefix}::1`)).status).toBe(200);
      // Each rejected /64 request must leave the wider counter available to its peers.
      expect((await send(`2001:db8:aaaa:${prefix}::2`)).status).toBe(429);
    }
    expect((await send("2001:db8:aaaa:6::1")).status).toBe(429);
    expect((await send("2001:db8:bbbb:1::1")).status).toBe(200);
    expect(transport).toHaveBeenCalledTimes(101);
  });

  it.each([0, -1, 1.5, Number.NaN])("rejects an invalid IPv6 prefix limit (%s)", (limit) => {
    expect(() =>
      fixture({
        rateLimit: {
          store: createMemoryRateLimitStore(),
          windowMs: 60_000,
          maxRequests: 1,
          ipHeader: "x-client-ip",
          ipv6PrefixLimit: limit,
        },
      }),
    ).toThrow("Invalid model proxy configuration.");
  });

  it("bounds memory rate entries without evicting active limits", async () => {
    let now = 100;
    const store = createMemoryRateLimitStore(() => now, 2);
    expect(await store.hit("first", 50)).toBe(1);
    expect(await store.hit("second", 50)).toBe(1);
    await expect(store.hit("third", 50)).rejects.toThrow();
    expect(await store.hit("first", 50)).toBe(2);
    now += 50;
    expect(await store.hit("third", 50)).toBe(1);
  });

  it("requires explicit permission for either in-memory store", () => {
    const rateLimit = {
      store: { hit: async () => 1 },
      windowMs: 60_000,
      maxRequests: 1,
      ipHeader: "x-client-ip",
    };
    const spend = {
      store: { reserve: async () => true, adjust: async () => undefined },
      prices,
      dailyCapMicroDollars: 4_000,
    };
    for (const allowInMemoryStores of [undefined, false]) {
      expect(() => fixture({ allowInMemoryStores, rateLimit })).toThrow(
        "Invalid model proxy configuration.",
      );
      expect(() => fixture({ allowInMemoryStores, spend })).toThrow(
        "Invalid model proxy configuration.",
      );
    }
    expect(() => fixture({ allowInMemoryStores: undefined, rateLimit, spend })).not.toThrow();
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
        ipHeader: "x-client-ip",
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

function trackedStore() {
  const store = createMemorySpendStore();
  return { reserve: vi.fn(store.reserve), adjust: vi.fn(store.adjust) };
}

function reserved(store: ReturnType<typeof trackedStore>): number {
  return store.reserve.mock.calls[0]?.[1] ?? 0;
}

function stalledStream() {
  const encoder = new TextEncoder();
  let writer!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      writer = controller;
      writer.enqueue(encoder.encode(sseFrame({ type: "message_start", message: { usage } })));
    },
  });
  return {
    response: new Response(body, { headers: { "content-type": "text/event-stream" } }),
    finish() {
      writer.enqueue(encoder.encode(sseFrame({ type: "message_delta", usage })));
      writer.enqueue(encoder.encode(sseFrame({ type: "message_stop" })));
      writer.close();
    },
  };
}

describe("createModelProxy accounting and upstream isolation", () => {
  // Review finding M1 on #845: one address could reserve the whole daily budget.
  it("caps each address's daily reservations below the global cap", async () => {
    const store = trackedStore();
    const { proxy, transport } = fixture({
      spend: { store, prices, dailyCapMicroDollars: 1_000_000, addressDailyCapMicroDollars: 4_000 },
    });
    // A gateway error without provider evidence keeps the whole reservation in place.
    transport.mockResolvedValueOnce(new Response("", { status: 502 }));
    expect((await proxy(request())).status).toBe(502);
    const reservation = reserved(store);
    expect(reservation).toBeGreaterThan(2_000);
    const [addressDay] = store.reserve.mock.calls[0] ?? [];
    expect(addressDay).toMatch(/^2\d{3}-\d{2}-\d{2}:address:[0-9a-f]{32}$/);
    expect(addressDay).not.toContain("192.0.2.10");

    const limited = await proxy(request());
    expect(limited.status).toBe(429);
    expect(await limited.json()).toEqual({ error: "Daily model budget for this address reached." });
    expect(transport).toHaveBeenCalledOnce();
    expect((await proxy(request(payload, { "x-client-ip": "192.0.2.11" }))).status).toBe(200);
  });

  it("shares the address budget across an IPv6 /48 and refunds it on settlement", async () => {
    const store = trackedStore();
    const { proxy, transport } = fixture({
      spend: { store, prices, dailyCapMicroDollars: 1_000_000, addressDailyCapMicroDollars: 4_000 },
    });
    const from = (ip: string) => request(payload, { "x-client-ip": ip });
    // Settled requests return all but their actual cost to the address budget.
    for (let i = 0; i < 5; i++) expect((await proxy(from(`2001:db8:1:${i}::1`))).status).toBe(200);
    transport.mockResolvedValueOnce(new Response("", { status: 502 }));
    expect((await proxy(from("2001:db8:1:9::1"))).status).toBe(502);
    expect((await proxy(from("2001:db8:1:a::1"))).status).toBe(429);
    expect((await proxy(from("2001:db8:2::1"))).status).toBe(200);
    const addressDays = new Set(
      store.reserve.mock.calls.map(([day]) => day).filter((day) => day.includes(":address:")),
    );
    expect(addressDays.size).toBe(2);
  });

  it("returns the address reservation when the global budget refuses", async () => {
    const store = trackedStore();
    const { proxy, transport } = fixture({
      now: () => new Date("2026-12-03T12:00:00Z"),
      spend: { store, prices, dailyCapMicroDollars: 10_000, addressDailyCapMicroDollars: 10_000 },
    });
    // Other addresses have already reserved most of the day's budget.
    expect(await store.reserve("2026-12-03", 9_000, 10_000)).toBe(true);
    store.reserve.mockClear();
    const response = await proxy(request());
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ error: "Daily model budget reached." });
    const [addressDay, amount] = store.reserve.mock.calls[0] ?? [];
    expect(String(addressDay)).toContain(":address:");
    expect(store.adjust).toHaveBeenCalledWith(addressDay, -Number(amount));
    expect(transport).not.toHaveBeenCalled();
  });

  it("returns the address reservation when the global reservation cannot be written", async () => {
    const store = trackedStore();
    const { proxy, transport } = fixture({
      spend: { store, prices, dailyCapMicroDollars: 10_000, addressDailyCapMicroDollars: 4_000 },
    });
    const reserve = store.reserve.getMockImplementation();
    if (!reserve) throw new Error("Expected the tracked reservation");
    let failing = true;
    store.reserve.mockImplementation((day, ...rest) => {
      if (failing && !day.includes(":address:")) return Promise.reject(new Error(secret));
      return reserve(day, ...rest);
    });
    for (let i = 0; i < 3; i++) {
      const response = await proxy(request());
      expect(response.status).toBe(503);
      expect(await response.text()).not.toContain(secret);
    }
    expect(transport).not.toHaveBeenCalled();
    // The address did not spend anything, so its own budget is still whole.
    failing = false;
    expect((await proxy(request())).status).toBe(200);
  });

  it.each([
    0, -1, 1.5, 1_000_001,
  ])("rejects an address cap of %s outside 1..dailyCap", (addressDailyCapMicroDollars) => {
    expect(() =>
      fixture({
        spend: {
          store: createMemorySpendStore(),
          prices,
          dailyCapMicroDollars: 1_000_000,
          addressDailyCapMicroDollars,
        },
      }),
    ).toThrow(/^Invalid model proxy configuration\.$/);
  });

  it("reserves against the UTC day using the serialized request, maximum input price and configured output cap", async () => {
    let now = new Date("2026-12-03T23:59:59Z");
    const store = trackedStore();
    const { proxy, transport } = fixture({
      now: () => now,
      spend: { store, prices, dailyCapMicroDollars: 4_000 },
    });
    expect((await proxy(request())).status).toBe(200);
    const bytes = new TextEncoder().encode(String(transport.mock.calls[0]?.[1].body)).length;
    const reservation = (bytes + 1024) * 3 + 64 * 2;
    expect(store.reserve).toHaveBeenCalledWith("2026-12-03", reservation, 4_000);
    expect(store.adjust).toHaveBeenCalledWith("2026-12-03", 8 - reservation);
    expect(await store.reserve("2026-12-03", 3_993, 4_000)).toBe(false);
    expect(await store.reserve("2026-12-03", 3_992, 4_000)).toBe(true);
    expect((await proxy(request())).status).toBe(429);
    now = new Date("2026-12-04T00:00:00Z");
    expect((await proxy(request())).status).toBe(200);
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("rejects simultaneous requests across proxy instances when only one reservation fits", async () => {
    const spend = { store: createMemorySpendStore(), prices, dailyCapMicroDollars: 4_000 };
    const first = fixture({ spend });
    const second = fixture({ spend });
    const entered = deferred<void>();
    const release = deferred<Response>();
    first.transport.mockImplementationOnce(() => {
      entered.resolve();
      return release.promise;
    });
    const serving = first.proxy(request());
    await entered.promise;
    expect((await second.proxy(request())).status).toBe(429);
    expect(second.transport).not.toHaveBeenCalled();
    release.resolve(Response.json(message));
    expect((await serving).status).toBe(200);
    expect((await second.proxy(request())).status).toBe(200);
  });

  it("enforces the concurrency cap across IPs and releases the slot after streaming metering", async () => {
    const { proxy, transport, waitUntil } = fixture({ maxInFlight: 1 });
    const { response, finish } = stalledStream();
    transport.mockResolvedValueOnce(response);
    expect((await proxy(request({ ...payload, stream: true }))).status).toBe(200);
    expect((await proxy(request(payload, { "x-client-ip": "192.0.2.11" }))).status).toBe(429);
    expect(transport).toHaveBeenCalledOnce();
    finish();
    await waitUntil.mock.calls[0]?.[0];
    expect((await proxy(request())).status).toBe(200);
  });

  it("releases the concurrency slot on upstream failure", async () => {
    const { proxy, transport } = fixture({ maxInFlight: 1 });
    transport.mockRejectedValueOnce(new Error(secret));
    expect((await proxy(request())).status).toBe(502);
    expect((await proxy(request())).status).toBe(200);
  });

  it("requires waitUntil unless streaming is explicitly disabled", async () => {
    expect(() => fixture({ waitUntil: undefined })).toThrow("Invalid model proxy configuration.");
    const { proxy, transport, waitUntil } = fixture({ streaming: false });
    expect((await proxy(request({ ...payload, stream: true }))).status).toBe(400);
    expect(transport).not.toHaveBeenCalled();
    transport.mockResolvedValueOnce(sseResponse([{ type: "message_stop" }]));
    expect((await proxy(request())).status).toBe(502);
    expect(waitUntil).not.toHaveBeenCalled();
    expect((await proxy(request())).status).toBe(200);
  });

  it("forwards SSE and settles cumulative final output and cached input exactly once", async () => {
    const store = trackedStore();
    const { proxy, transport, waitUntil } = fixture({
      spend: { store, prices, dailyCapMicroDollars: 4_000 },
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
    expect(waitUntil).toHaveBeenCalledOnce();
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    expect(await response.text()).toContain("Café");
    await waitUntil.mock.calls[0]?.[0];
    expect(store.adjust.mock.calls).toEqual([
      [store.reserve.mock.calls[0]?.[0], 24 - reserved(store)],
    ]);
  });

  it("registers and retains the reservation until metering finishes after a client disconnects", async () => {
    const store = trackedStore();
    const { proxy, transport, waitUntil } = fixture({
      spend: { store, prices, dailyCapMicroDollars: 4_000 },
    });
    const { response, finish } = stalledStream();
    transport.mockResolvedValueOnce(response);
    const read = (await proxy(request({ ...payload, stream: true }))).body?.getReader();
    expect(waitUntil).toHaveBeenCalledOnce();
    expect((await read?.read())?.done).toBe(false);
    const cancel = read?.cancel();
    expect((await proxy(request())).status).toBe(429);
    expect(store.adjust).not.toHaveBeenCalled();
    finish();
    await Promise.all([cancel, waitUntil.mock.calls[0]?.[0]]);
    expect(store.adjust.mock.calls).toEqual([
      [store.reserve.mock.calls[0]?.[0], 8 - reserved(store)],
    ]);
    expect((await proxy(request())).status).toBe(200);
  });

  it("meters a streaming response even if the caller delays reading the body", async () => {
    const store = trackedStore();
    const { proxy, transport, waitUntil } = fixture({
      spend: { store, prices, dailyCapMicroDollars: 4_000 },
    });
    transport.mockResolvedValueOnce(
      sseResponse([
        { type: "message_start", message: { usage: { input_tokens: 2 } } },
        { type: "message_delta", usage: { output_tokens: 3 } },
        { type: "message_stop" },
      ]),
    );
    const response = await proxy(request({ ...payload, stream: true }));
    await waitUntil.mock.calls[0]?.[0];
    expect(store.adjust).toHaveBeenCalledOnce();
    expect(await response.text()).toContain("event: message_stop");
  });

  it("retains the reservation when JSON usage cannot be metered", async () => {
    const store = trackedStore();
    const { proxy, transport } = fixture({
      spend: { store, prices, dailyCapMicroDollars: 4_000 },
    });
    transport.mockResolvedValueOnce(
      Response.json({ ...message, usage: { ...usage, output_tokens: -1 } }),
    );
    expect((await proxy(request())).status).toBe(502);
    expect((await proxy(request())).status).toBe(429);
    expect(store.adjust).not.toHaveBeenCalled();
    expect(transport).toHaveBeenCalledOnce();
  });

  it.each([
    "truncation",
    "error before start",
    "error after start",
  ])("charges only the affected request after %s", async (failure) => {
    const store = trackedStore();
    const { proxy, transport } = fixture({
      spend: { store, prices, dailyCapMicroDollars: 8_000 },
    });
    const events: Record<string, unknown>[] = [];
    if (failure !== "error before start") {
      events.push(
        {
          type: "message_start",
          message: {
            usage: {
              input_tokens: 2,
              output_tokens: 0,
              cache_creation_input_tokens: 4,
              cache_read_input_tokens: 4,
            },
          },
        },
        { type: "message_delta", usage: { output_tokens: 1 } },
      );
    }
    if (failure !== "truncation") {
      events.push({ type: "error", error: { type: "overloaded_error" } });
    }
    transport.mockResolvedValueOnce(sseResponse(events));
    const response = await proxy(request({ ...payload, stream: true }));
    expect(await response.text()).toContain("event: error");
    const day = store.reserve.mock.calls[0]?.[0] ?? "";
    const cost = failure === "error after start" ? 144 : reserved(store);
    if (failure === "error after start") {
      expect(store.adjust.mock.calls).toEqual([[day, cost - reserved(store)]]);
    } else {
      expect(store.adjust).not.toHaveBeenCalled();
    }
    expect(await store.reserve(day, 8_001 - cost, 8_000)).toBe(false);
    expect((await proxy(request())).status).toBe(200);
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("fails closed on reservation or adjustment failure", async () => {
    for (const failOnReserve of [true, false]) {
      const store = trackedStore();
      if (failOnReserve) store.reserve.mockRejectedValue(new Error(secret));
      else store.adjust.mockRejectedValue(new Error(secret));
      const { proxy, transport } = fixture({
        spend: { store, prices, dailyCapMicroDollars: 4_000 },
      });
      const response = await proxy(request());
      expect(response.status).toBe(503);
      expect(await response.text()).not.toContain(secret);
      expect((await proxy(request())).status).toBe(503);
      expect(transport).toHaveBeenCalledTimes(failOnReserve ? 0 : 1);
    }
  });

  it.each([
    400, 401, 429,
  ])("refunds upstream %d without forwarding headers or body", async (status) => {
    const store = trackedStore();
    const { proxy, transport } = fixture({
      spend: { store, prices, dailyCapMicroDollars: 4_000 },
    });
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
    expect(store.adjust.mock.calls).toEqual([[store.reserve.mock.calls[0]?.[0], -reserved(store)]]);
    expect((await proxy(request())).status).toBe(200);
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it.each([
    new Response("upstream failed", { status: 500, headers: { "request-id": "req_test" } }),
    new Response(
      JSON.stringify({ type: "error", error: { type: "overloaded_error", message: secret } }),
      { status: 529 },
    ),
  ])("refunds provider-identified $status without exposing the identifying data", async (upstream) => {
    const store = trackedStore();
    const { proxy, transport } = fixture({
      spend: { store, prices, dailyCapMicroDollars: 4_000 },
    });
    transport.mockResolvedValueOnce(upstream);
    const response = await proxy(request());
    expect(response.status).toBe(upstream.status);
    expect(response.headers.has("request-id")).toBe(false);
    expect(await response.json()).toEqual({ error: "Model upstream rejected the request." });
    expect(store.adjust.mock.calls).toEqual([[store.reserve.mock.calls[0]?.[0], -reserved(store)]]);
    expect((await proxy(request())).status).toBe(200);
  });

  it.each([
    new Response("<html>Bad gateway</html>", { status: 502 }),
    Response.json({ type: "error", error: { message: secret } }, { status: 504 }),
    Response.json({ error: { type: "api_error", message: secret } }, { status: 524 }),
    Response.json(
      { type: "error", error: { type: "gateway_error", message: secret } },
      { status: 502 },
    ),
    new Response("x".repeat(17 * 1024), { status: 502 }),
  ])("keeps the reservation for an ambiguous HTTP $status", async (upstream) => {
    const store = trackedStore();
    const { proxy, transport } = fixture({
      spend: { store, prices, dailyCapMicroDollars: 4_000 },
    });
    transport.mockResolvedValueOnce(upstream);
    const response = await proxy(request());
    expect(response.status).toBe(upstream.status);
    expect(await response.text()).not.toContain(secret);
    expect(store.adjust).not.toHaveBeenCalled();
    expect((await proxy(request())).status).toBe(429);
    expect(transport).toHaveBeenCalledOnce();
  });

  it("fails closed if the spend store cannot record a refund", async () => {
    const store = trackedStore();
    const { proxy, transport } = fixture({
      spend: { store, prices, dailyCapMicroDollars: 8_000 },
    });
    store.adjust.mockRejectedValueOnce(new Error(secret));
    transport.mockResolvedValueOnce(new Response(null, { status: 400 }));
    const response = await proxy(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "Model budget is unavailable." });
    expect((await proxy(request())).status).toBe(503);
    expect(transport).toHaveBeenCalledOnce();
  });

  it.each([
    ["a thrown transport error", () => Promise.reject(new Error(secret))],
    ["an unknown upstream status", async () => Response.error()],
    ["an upstream redirect", async () => new Response(null, { status: 302 })],
    [
      "an unreadable success body",
      async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.error(new Error(secret));
            },
          }),
        ),
    ],
  ] as const)("retains the reservation after %s", async (_failure, send) => {
    const store = trackedStore();
    const { proxy, transport } = fixture({
      spend: { store, prices, dailyCapMicroDollars: 4_000 },
    });
    transport.mockImplementationOnce(send);
    const response = await proxy(request());
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain(secret);
    expect(store.adjust).not.toHaveBeenCalled();
    expect((await proxy(request())).status).toBe(429);
    expect(transport).toHaveBeenCalledOnce();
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
          delta: { type: "text_delta", text: secret.slice(cut, cut + 3) },
        },
        {
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: secret.slice(cut + 3) },
        },
        { type: "message_delta", usage },
        { type: "message_stop" },
      ]),
    );
    const reflectedBody = await (
      await fixtureB.proxy(request({ ...payload, stream: true }))
    ).text();
    expect(reflectedBody).toContain("event: error");
    expect(reflectedBody).not.toContain(secret.slice(0, cut));
    expect(reflectedBody).not.toContain(secret.slice(cut));
  });

  it("does not release the first fragment of a key split across text blocks", async () => {
    const { proxy, transport } = fixture();
    const cut = 9;
    transport.mockResolvedValueOnce(
      sseResponse([
        { type: "message_start", message: { usage } },
        {
          type: "content_block_start",
          index: 0,
          content_block: { type: "text", text: secret.slice(0, cut) },
        },
        { type: "content_block_stop", index: 0 },
        {
          type: "content_block_start",
          index: 1,
          content_block: { type: "text", text: secret.slice(cut) },
        },
        { type: "content_block_stop", index: 1 },
        { type: "message_delta", usage },
        { type: "message_stop" },
      ]),
    );
    const body = await (await proxy(request({ ...payload, stream: true }))).text();
    expect(body).toContain("event: error");
    expect(body).not.toContain(secret.slice(0, cut));
    expect(body).not.toContain(secret.slice(cut));
  });

  it("does not release split key fragments in tool JSON", async () => {
    const { proxy, transport } = fixture();
    const cut = 9;
    transport.mockResolvedValueOnce(
      sseResponse([
        { type: "message_start", message: { usage } },
        {
          type: "content_block_start",
          index: 0,
          content_block: { type: "tool_use", id: "one", name: "look", input: {} },
        },
        {
          type: "content_block_delta",
          index: 0,
          delta: { type: "input_json_delta", partial_json: `{"value":"${secret.slice(0, cut)}` },
        },
        {
          type: "content_block_delta",
          index: 0,
          delta: { type: "input_json_delta", partial_json: `${secret.slice(cut)}"}` },
        },
        { type: "content_block_stop", index: 0 },
        { type: "message_delta", usage },
        { type: "message_stop" },
      ]),
    );
    const body = await (await proxy(request({ ...payload, stream: true }))).text();
    expect(body).toContain("event: error");
    expect(body).not.toContain(secret.slice(0, cut));
    expect(body).not.toContain(secret.slice(cut));
  });

  it("does not release split key fragments in thinking", async () => {
    const { proxy, transport } = fixture();
    const cut = 9;
    transport.mockResolvedValueOnce(
      sseResponse([
        { type: "message_start", message: { usage } },
        {
          type: "content_block_start",
          index: 0,
          content_block: { type: "thinking", thinking: "", signature: "" },
        },
        {
          type: "content_block_delta",
          index: 0,
          delta: { type: "thinking_delta", thinking: `Ordinary. ${secret.slice(0, cut)}` },
        },
        {
          type: "content_block_delta",
          index: 0,
          delta: { type: "thinking_delta", thinking: secret.slice(cut) },
        },
        { type: "content_block_stop", index: 0 },
        { type: "message_delta", usage },
        { type: "message_stop" },
      ]),
    );
    const body = await (await proxy(request({ ...payload, stream: true }))).text();
    expect(body).toContain("event: error");
    expect(body).not.toContain(secret.slice(0, cut));
    expect(body).not.toContain(secret.slice(cut));
  });

  /** One thinking block per text, as an upstream stream. */
  const thinkingBlocks = (...texts: string[]) => [
    { type: "message_start", message: { usage } },
    ...texts.flatMap((thinking, index) => [
      {
        type: "content_block_start",
        index,
        content_block: { type: "thinking", thinking: "", signature: "" },
      },
      { type: "content_block_delta", index, delta: { type: "thinking_delta", thinking } },
      { type: "content_block_stop", index },
    ]),
    { type: "message_delta", usage },
    { type: "message_stop" },
  ];
  const productionKey = `sk-ant-api03-${"q7Zx".repeat(8)}`;

  it.each([
    4, 13,
  ])("does not release a key split after %d characters across thinking blocks", async (cut) => {
    const { proxy, transport } = fixture({ apiKey: productionKey });
    transport.mockResolvedValueOnce(
      sseResponse(thinkingBlocks(productionKey.slice(0, cut), productionKey.slice(cut))),
    );
    const body = await (await proxy(request({ ...payload, stream: true }))).text();
    expect(body).toContain("event: error");
    expect(body).not.toContain(productionKey.slice(cut));
  });

  it("forwards thinking that ends with the prefix every key shares, but no more", async () => {
    const { proxy, transport } = fixture({ apiKey: productionKey });
    const shared = "Keys use the public prefix sk-ant-api03-";
    transport.mockResolvedValueOnce(sseResponse(thinkingBlocks(shared, "Next.")));
    const body = await (await proxy(request({ ...payload, stream: true }))).text();
    expect(body).toContain(shared);
    expect(body).toContain("event: message_stop");
    transport.mockResolvedValueOnce(sseResponse(thinkingBlocks(`${shared}q7`, "Next.")));
    const longer = await (await proxy(request({ ...payload, stream: true }))).text();
    expect(longer).toContain("event: error");
    expect(longer).not.toContain("sk-ant-api03-q7");
  });

  it("forwards ordinary thinking and its signature unchanged", async () => {
    const { proxy, transport } = fixture();
    const events = [
      { type: "message_start", message: { usage } },
      {
        type: "content_block_start",
        index: 0,
        content_block: { type: "thinking", thinking: "", signature: "" },
      },
      // The first delta ends with a possible key prefix that the next one rules out.
      {
        type: "content_block_delta",
        index: 0,
        delta: { type: "thinking_delta", thinking: `Compare ${secret.slice(0, 3)}` },
      },
      {
        type: "content_block_delta",
        index: 0,
        delta: { type: "thinking_delta", thinking: " prices." },
      },
      {
        type: "content_block_delta",
        index: 0,
        delta: { type: "signature_delta", signature: "opaque" },
      },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", usage },
      { type: "message_stop" },
    ];
    transport.mockResolvedValueOnce(sseResponse(events));
    const body = await (await proxy(request({ ...payload, stream: true }))).text();
    expect(body).toBe(
      events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""),
    );
  });

  it.each([4, 5, 9])("filters a terminal key prefix of length %d", async (length) => {
    const { proxy, transport } = fixture();
    const ordinary = "ordinary text ";
    const prefix = secret.slice(0, length);
    const fragments = [prefix.slice(0, 2), prefix.slice(2)];
    transport.mockResolvedValueOnce(
      sseResponse([
        { type: "message_start", message: { usage } },
        {
          type: "content_block_start",
          index: 0,
          content_block: { type: "text", text: ordinary + fragments[0] },
        },
        {
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: fragments[1] },
        },
        { type: "content_block_stop", index: 0 },
        { type: "message_delta", usage },
        { type: "message_stop" },
      ]),
    );
    const body = await (await proxy(request({ ...payload, stream: true }))).text();
    expect(body).toContain(JSON.stringify(length > 4 ? ordinary : ordinary + fragments[0]));
    expect(body).toContain(JSON.stringify(length > 4 ? "" : fragments[1]));
    if (length > 4) {
      expect(body).not.toContain(ordinary + fragments[0]);
      expect(body).not.toContain(JSON.stringify(fragments[1]));
    }
    expect(body).toContain("event: content_block_stop");
    expect(body).toContain("event: message_stop");
    expect(body).not.toContain("event: error");
  });

  it("forwards a possible key prefix when later text rules out a match", async () => {
    const { proxy, transport } = fixture();
    const prefix = secret.slice(0, 9);
    transport.mockResolvedValueOnce(
      sseResponse([
        { type: "message_start", message: { usage } },
        {
          type: "content_block_start",
          index: 0,
          content_block: { type: "text", text: prefix },
        },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "ect demo" } },
        { type: "content_block_stop", index: 0 },
        { type: "message_delta", usage },
        { type: "message_stop" },
      ]),
    );
    const body = await (await proxy(request({ ...payload, stream: true }))).text();
    expect(body).toContain(JSON.stringify(prefix));
    expect(body).toContain(JSON.stringify("ect demo"));
    expect(body).toContain("event: message_stop");
    expect(body).not.toContain("event: error");
  });

  it("discards a tool JSON tail that ends with a long key prefix and fails the stream", async () => {
    const { proxy, transport } = fixture();
    const prefix = secret.slice(0, 9);
    transport.mockResolvedValueOnce(
      sseResponse([
        { type: "message_start", message: { usage } },
        {
          type: "content_block_start",
          index: 0,
          content_block: { type: "tool_use", id: "one", name: "look", input: {} },
        },
        {
          type: "content_block_delta",
          index: 0,
          delta: { type: "input_json_delta", partial_json: `{"value":"${prefix}` },
        },
        { type: "content_block_stop", index: 0 },
        { type: "message_delta", usage },
        { type: "message_stop" },
      ]),
    );
    const body = await (await proxy(request({ ...payload, stream: true }))).text();
    expect(body).not.toContain(prefix);
    expect(body).toContain("event: error");
    expect(body).not.toContain("event: message_stop");
  });

  it.each([
    { cacheRead: 0 },
    { cacheWrite: 0 },
    { input: 0 },
    { output: 0 },
    { cacheRead: -1 },
    { cacheWrite: Number.NaN },
    { output: Number.POSITIVE_INFINITY },
    { cacheRead: 0.5 },
    // Cache writes cost more than plain input; a lower write price would under-charge them.
    { cacheWrite: 999_999 },
  ])("rejects a zero, non-positive, non-finite or under-priced rate (%j)", (override) => {
    // Review finding M2 on #845: a zero cache price made cached input free at settlement.
    const priced = { [model]: { ...prices[model], ...override } } as typeof prices;
    expect(() => fixture({ spend: { ...fixture().spendConfig, prices: priced } })).toThrow(
      /^Invalid model proxy configuration\.$/,
    );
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
