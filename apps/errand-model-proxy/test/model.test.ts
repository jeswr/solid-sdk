// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-proxyapp)
import { EventEmitter, once } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
import {
  apiKey,
  endpoint,
  finish,
  memoryConfig,
  message,
  origin,
  post,
  preflight,
  redisToken,
  requestContext,
  start,
  stubConfig,
  stubUpstreams,
} from "./fixtures.ts";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

const malformed = {
  ERRAND_MODEL_API_KEY: ["", `invalid ${apiKey}`, `\n${apiKey}`],
  ERRAND_MODEL_ID: [" ", "not a model", "https://example.org"],
  ERRAND_MODEL_ORIGINS: [
    "",
    "https://errand.example/",
    "http://errand.example",
    "https://user@errand.example",
    "https://errand.example?",
    "https://errand.example#hash",
    "https://errand.example,",
    "https://errand.example,invalid",
  ],
  ERRAND_MODEL_DAILY_CAP_MICRODOLLARS: [" ", "0", "-1", "1.5", "1e6", "9007199254740992"],
  ERRAND_MODEL_INPUT_PRICE: ["-1", "0"],
  ERRAND_MODEL_OUTPUT_PRICE: ["0", "NaN"],
  ERRAND_MODEL_CACHE_READ_PRICE: ["1.5", "0"],
  ERRAND_MODEL_CACHE_WRITE_PRICE: ["9007199254740992", "0", "2999999"],
  UPSTASH_REDIS_REST_URL: [
    "",
    "https://",
    "redis.example",
    "http://redis.example",
    "https:/redis.example",
    "https://secret@redis.example",
    "https://redis.example?x=1",
    "https://redis.example#",
  ],
  UPSTASH_REDIS_REST_TOKEN: ["", " ", `\r\n${redisToken}`, "bad,token"],
};

it.each(
  Object.entries(malformed),
)("fails closed for missing or malformed %s", async (name, values) => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  for (const value of [undefined, ...values]) {
    stubConfig({ ERRAND_MODEL_ALLOW_MEMORY_STORES: "1", [name]: value });
    vi.resetModules();
    const { POST, OPTIONS } = await import("../api/model.ts");
    for (const response of [await OPTIONS(preflight()), await POST(post())]) {
      expect(response.status).toBe(503);
      const body = await response.text();
      expect(body).toBe("Model proxy unavailable");
      expect(body).not.toContain(apiKey);
      expect(body).not.toContain(redisToken);
    }
  }
  expect(fetch).not.toHaveBeenCalled();
});

it.each([
  undefined,
  "",
  "0",
  "true",
  " 1",
])("refuses to start without Redis when the memory opt-in is %j", async (optIn) => {
  stubConfig({ ...memoryConfig, ERRAND_MODEL_ALLOW_MEMORY_STORES: optIn });
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const { modelConfigured, OPTIONS, POST } = await import("../api/model.ts");
  expect(modelConfigured).toBe(false);
  for (const response of [await OPTIONS(preflight()), await POST(post())]) {
    expect(response.status).toBe(503);
    expect(await response.text()).toBe("Model proxy unavailable");
  }
  expect(fetch).not.toHaveBeenCalled();
});

it("refuses blank Redis credentials even with the memory opt-in", async () => {
  stubConfig({ ...memoryConfig, UPSTASH_REDIS_REST_URL: "", UPSTASH_REDIS_REST_TOKEN: "" });
  const { OPTIONS } = await import("../api/model.ts");
  expect((await OPTIONS(preflight())).status).toBe(503);
});

it("keeps the initial configuration for the lifetime of the module", async () => {
  stubConfig();
  const { OPTIONS } = await import("../api/model.ts");
  vi.stubEnv("ERRAND_MODEL_ORIGINS", "https://later.example");
  expect((await OPTIONS(preflight("https://later.example"))).status).toBe(403);
  const response = await OPTIONS(preflight(origin));
  expect(response.status).toBe(204);
  expect(response.headers.get("access-control-allow-origin")).toBe(origin);
});

it.each([
  undefined,
  "1",
])("uses shared stores and registers metering with a memory opt-in of %j", async (optIn) => {
  stubConfig({ VERCEL: "1", ERRAND_MODEL_ALLOW_MEMORY_STORES: optIn });
  const fetch = stubUpstreams(
    () => new Response(start + finish, { headers: { "content-type": "text/event-stream" } }),
  );
  const { maxBodyBytes, POST } = await import("../api/model.ts");
  const context = { waitUntil: vi.fn<(promise: Promise<void>) => void>() };
  const get = vi.fn(() => context);
  vi.stubGlobal(requestContext, { get });

  const response = await POST(post());
  expect(response.status).toBe(200);
  expect(await response.text()).toBe(start + finish);
  expect(get).toHaveBeenCalled();
  expect(context.waitUntil).toHaveBeenCalledExactlyOnceWith(expect.any(Promise));
  expect(context.waitUntil.mock.contexts).toEqual([context]);
  await context.waitUntil.mock.calls[0]?.[0];

  const [rate, prefix, addressReserve, reserve, upstream, settle, addressSettle] = fetch.mock.calls;
  expect(fetch).toHaveBeenCalledTimes(7);
  expect(JSON.parse(String(rate?.[1].body)).slice(2)).toEqual([
    "1",
    'errand:model:rate:["2001:db8:0:0::/64"]',
    "60000",
  ]);
  expect(JSON.parse(String(prefix?.[1].body)).slice(2)).toEqual([
    "1",
    'errand:model:rate:["2001:db8:0::/48"]',
    "60000",
  ]);
  const outboundBody = String(upstream?.[1].body);
  expect(JSON.parse(outboundBody).max_tokens).toBe(2048);
  const reservation = Math.ceil((Buffer.byteLength(outboundBody) + 1024) * 3.75) + 2048 * 15;
  expect(JSON.parse(String(reserve?.[1].body)).slice(4)).toEqual([
    String(reservation),
    "1000000",
    "259200",
  ]);
  expect(JSON.parse(String(settle?.[1].body)).slice(4)).toEqual([
    String(2 * 3 + 3 * 15 - reservation),
  ]);
  // Review finding M1 on #845: each address (IPv6 /48) also has a default cap. A tenth of this
  // daily cap is below one full-size request, so the default is that request's reservation.
  const addressKey = JSON.parse(String(addressReserve?.[1].body))[3];
  expect(addressKey).toMatch(/^errand:model:spend:\d{4}-\d{2}-\d{2}:address:[0-9a-f]{32}$/);
  expect(JSON.parse(String(addressReserve?.[1].body)).slice(4)).toEqual([
    String(reservation),
    String((maxBodyBytes + 256 + 1024) * 3.75 + 2048 * 15),
    "259200",
  ]);
  expect(JSON.parse(String(addressSettle?.[1].body)).slice(3)).toEqual([
    addressKey,
    String(2 * 3 + 3 * 15 - reservation),
  ]);
});

it("allows streaming without a lifetime hook outside Vercel", async () => {
  stubConfig();
  stubUpstreams(
    () => new Response(start + finish, { headers: { "content-type": "text/event-stream" } }),
  );
  const { POST } = await import("../api/model.ts");
  const response = await POST(post());
  expect(response.status).toBe(200);
  expect(await response.text()).toBe(start + finish);
});

it("fails closed before contacting upstream when the Vercel lifetime hook is missing", async () => {
  stubConfig({ VERCEL: "1" });
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const { POST } = await import("../api/model.ts");
  const response = await POST(post());
  expect(response.status).toBe(503);
  expect(await response.text()).toBe("Model proxy unavailable");
  expect(fetch).not.toHaveBeenCalled();
});

it.each([
  ["rate", "/64", 11],
  ["rate", "/48", 101],
  ["spend", "", 0],
] as const)("blocks an exhausted %s counter (%s) before calling Anthropic", async (counter, suffix, count) => {
  stubConfig();
  const upstream = vi.fn(() => Response.json({ usage: { input_tokens: 2, output_tokens: 3 } }));
  const exhausted = vi.fn((key: string) =>
    key.startsWith(`errand:model:${counter}:`) && (!suffix || key.endsWith(`${suffix}"]`))
      ? count
      : 1,
  );
  stubUpstreams(upstream, exhausted);
  const { POST } = await import("../api/model.ts");
  expect((await POST(post())).status).toBe(429);
  expect(exhausted).toHaveBeenCalled();
  expect(upstream).not.toHaveBeenCalled();
});

it("enforces the per-IP memory rate limit and opens a new window after one minute", async () => {
  stubConfig(memoryConfig);
  vi.useFakeTimers({ toFake: ["Date"] });
  const fetch = stubUpstreams(() =>
    Response.json({ usage: { input_tokens: 2, output_tokens: 3 } }),
  );
  const { modelConfigured, POST, OPTIONS } = await import("../api/model.ts");
  expect(modelConfigured).toBe(true);
  expect((await OPTIONS(preflight())).status).toBe(204);

  const body = { ...message, stream: false };
  // Review finding M1 on #845: the default per-address rate is 10 a minute.
  for (let i = 0; i < 10; i++) expect((await POST(post(body))).status).toBe(200);
  const limited = await POST(post(body, "2001:db8::2"));
  expect(limited.status).toBe(429);
  expect(await limited.json()).toEqual({ error: "Model rate limit reached." });
  expect(fetch).toHaveBeenCalledTimes(10);
  expect((await POST(post(body, "192.0.2.1"))).status).toBe(200);

  vi.advanceTimersByTime(60_000);
  expect((await POST(post(body))).status).toBe(200);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(
    Array(12).fill("https://api.anthropic.com/v1/messages"),
  );
});

it("enforces the UTC daily memory budget across IPs in the same instance", async () => {
  stubConfig({
    ...memoryConfig,
    ERRAND_MODEL_DAILY_CAP_MICRODOLLARS: "40000",
    ERRAND_MODEL_ADDRESS_DAILY_CAP_MICRODOLLARS: "40000",
  });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-08T23:59:59Z"));
  // The first request fits. Its actual cost plus the next reservation exceeds the cap.
  const fetch = stubUpstreams(() =>
    Response.json({ usage: { input_tokens: 1000, output_tokens: 500 } }),
  );
  const { POST } = await import("../api/model.ts");
  const body = { ...message, stream: false };
  expect((await POST(post(body))).status).toBe(200);
  const limited = await POST(post(body, "192.0.2.1"));
  expect(limited.status).toBe(429);
  expect(await limited.json()).toEqual({ error: "Daily model budget reached." });
  expect(fetch).toHaveBeenCalledTimes(1);

  vi.resetModules();
  const second = await import("../api/model.ts");
  expect((await second.POST(post(body))).status).toBe(200);
  expect((await POST(post(body))).status).toBe(429);
  vi.setSystemTime(new Date("2026-12-09T00:00:00Z"));
  expect((await POST(post(body))).status).toBe(200);
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("fails closed with a generic error when configured Redis is unavailable", async () => {
  stubConfig({ ERRAND_MODEL_ALLOW_MEMORY_STORES: "1" });
  const upstream = vi.fn(() => Response.json({ usage: { input_tokens: 2, output_tokens: 3 } }));
  stubUpstreams(upstream, () => {
    throw new Error(redisToken);
  });
  const { POST } = await import("../api/model.ts");
  const response = await POST(post());
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: "Model rate limit is unavailable." });
  expect(upstream).not.toHaveBeenCalled();
});

it("allows 12 custom tools and rejects extra tools, oversized payloads, and other models", async () => {
  stubConfig();
  const upstream = vi.fn(() => Response.json({ usage: { input_tokens: 2, output_tokens: 3 } }));
  stubUpstreams(upstream);
  const { POST } = await import("../api/model.ts");
  const tools = Array.from({ length: 13 }, (_, index) => ({
    name: `tool_${index}`,
    input_schema: { type: "object", properties: {} },
  }));
  expect((await POST(post({ ...message, tools: tools.slice(1) }))).status).toBe(200);
  expect((await POST(post({ ...message, tools }))).status).toBe(400);
  expect((await POST(post({ ...message, model: "different-model" }))).status).toBe(403);
  const largeRequest = new Request(endpoint, {
    method: "POST",
    headers: post().headers,
    body: JSON.stringify(message).padEnd(65537),
  });
  expect((await POST(largeRequest)).status).toBe(413);
  expect(upstream).toHaveBeenCalledTimes(1);
});

it("caps each instance at eight in-flight calls", async () => {
  stubConfig();
  const lifecycle = new EventEmitter();
  const allStarted = once(lifecycle, "all started");
  const release = once(lifecycle, "release");
  const upstream = vi.fn(async () => {
    const calls = upstream.mock.calls.length;
    if (calls === 8) lifecycle.emit("all started");
    if (calls <= 8) await release;
    return Response.json({ usage: { input_tokens: 2, output_tokens: 3 } });
  });
  stubUpstreams(upstream);
  const { POST } = await import("../api/model.ts");
  const pending = Array.from({ length: 8 }, () => POST(post()));
  try {
    await allStarted;
    expect((await POST(post())).status).toBe(429);
    expect(upstream).toHaveBeenCalledTimes(8);
  } finally {
    lifecycle.emit("release");
    expect((await Promise.all(pending)).map(({ status }) => status)).toEqual(Array(8).fill(200));
  }
});

it.each([
  { mode: "Upstash", config: {} },
  { mode: "memory", config: memoryConfig },
])("suppresses a reflected API key and upstream exceptions in $mode mode", async ({ config }) => {
  stubConfig(config);
  const upstream = vi.fn<() => Response>(() => {
    throw new Error(apiKey);
  });
  const reflected = Response.json({
    content: [{ type: "text", text: apiKey }],
    usage: { input_tokens: 2, output_tokens: 3 },
  });
  upstream.mockReturnValueOnce(reflected);
  stubUpstreams(upstream);
  const { POST } = await import("../api/model.ts");
  for (let i = 0; i < 2; i++) {
    const response = await POST(post({ ...message, stream: false }));
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "Model upstream failed." });
  }
  expect(upstream).toHaveBeenCalledTimes(2);
});

it("turns off up-front thinking for claude-sonnet-5-5 and admits its echoed thinking blocks", async () => {
  // Review finding H1 on #845: the pinned model returns thinking blocks between tool calls.
  stubConfig({ ERRAND_MODEL_ID: "claude-sonnet-5-5" });
  const upstream = vi.fn(() => Response.json({ usage: { input_tokens: 2, output_tokens: 3 } }));
  const fetch = stubUpstreams(upstream);
  const { POST } = await import("../api/model.ts");
  const body = {
    ...message,
    model: "claude-sonnet-5-5",
    stream: false,
    thinking: { type: "adaptive" },
    tools: [{ name: "look", input_schema: { type: "object" } }],
    messages: [
      { role: "user", content: "Find a sticker." },
      {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "", signature: "EqMBCkYICxIMplaceholder" },
          { type: "thinking", thinking: "Searching first.", signature: "Es8CCkYICxIMplaceholder" },
          { type: "tool_use", id: "toolu_01", name: "look", input: { query: "sticker" } },
        ],
      },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_01", content: "ok" }] },
    ],
  };
  expect((await POST(post(body))).status).toBe(200);
  const sent = fetch.mock.calls.find(([url]) => String(url).startsWith("https://api.anthropic"));
  const forwarded = JSON.parse(String(sent?.[1].body));
  expect(forwarded.thinking).toEqual({ type: "between_tools" });
  expect(forwarded.messages).toEqual(body.messages);
  expect(upstream).toHaveBeenCalledOnce();
});

it.each([
  { VERCEL: "1" },
  { VERCEL: "true" },
  { VERCEL_ENV: "production" },
  { VERCEL_ENV: "preview" },
  { VERCEL_URL: "errand-model-proxy.vercel.app" },
  { NODE_ENV: "production" },
])("refuses in-memory stores on a deployed instance (%j)", async (deployment) => {
  // Review finding H2 on #845: per-instance counters would reset the daily cap per instance.
  stubConfig({ ...memoryConfig, ...deployment });
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const { modelConfigured, POST } = await import("../api/model.ts");
  expect(modelConfigured).toBe(false);
  const response = await POST(post());
  expect(response.status).toBe(503);
  expect(await response.text()).toBe("Model proxy unavailable");
  expect(error).toHaveBeenCalledWith(
    expect.stringContaining("In-memory quota stores are refused on a deployed instance"),
  );
  expect(fetch).not.toHaveBeenCalled();
});

it("applies configured per-address rate and daily caps", async () => {
  stubConfig({
    ...memoryConfig,
    ERRAND_MODEL_RATE_PER_MINUTE: "3",
    ERRAND_MODEL_ADDRESS_DAILY_CAP_MICRODOLLARS: "50000",
  });
  const fetch = stubUpstreams(() =>
    Response.json({ usage: { input_tokens: 1000, output_tokens: 1000 } }),
  );
  const { POST } = await import("../api/model.ts");
  const body = { ...message, stream: false };
  // Each settled call costs 18,000; the next reservation (about 35,000) must also fit.
  expect((await POST(post(body))).status).toBe(200);
  const spent = await POST(post(body));
  expect(spent.status).toBe(429);
  expect(await spent.json()).toEqual({ error: "Daily model budget for this address reached." });
  expect((await POST(post(body, "192.0.2.1"))).status).toBe(200);
  expect((await POST(post(body, "192.0.2.1"))).status).toBe(429);
  expect((await POST(post(body, "192.0.2.1"))).status).toBe(429);
  const limited = await POST(post(body, "192.0.2.1"));
  expect(await limited.json()).toEqual({ error: "Model rate limit reached." });
  expect(fetch).toHaveBeenCalledTimes(2);
});

it.each([
  ["ERRAND_MODEL_ADDRESS_DAILY_CAP_MICRODOLLARS", ["", "0", "1.5", "-1", "1000001"]],
  ["ERRAND_MODEL_RATE_PER_MINUTE", ["", "0", "x", "1.5", "61"]],
])("fails closed for a malformed optional %s", async (name, values) => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  for (const value of values) {
    stubConfig({ [name]: value });
    vi.resetModules();
    const { modelConfigured, POST } = await import("../api/model.ts");
    expect(modelConfigured).toBe(false);
    expect((await POST(post())).status).toBe(503);
  }
  expect(fetch).not.toHaveBeenCalled();
});

it("leaves room for one request of the largest size in the default address cap", async () => {
  // A tenth of this daily cap (USD 0.05) is less than one full-size reservation (about USD 0.28).
  stubConfig({ ...memoryConfig, ERRAND_MODEL_DAILY_CAP_MICRODOLLARS: "500000" });
  const fetch = stubUpstreams(() =>
    Response.json({ usage: { input_tokens: 60_000, output_tokens: 10 } }),
  );
  const { maxBodyBytes, POST } = await import("../api/model.ts");
  const body = (content: string) => ({
    ...message,
    stream: false,
    messages: [{ role: "user", content }],
  });
  const overhead = JSON.stringify(body("")).length;
  const full = body("x".repeat(maxBodyBytes - overhead));
  expect(JSON.stringify(full)).toHaveLength(maxBodyBytes);
  expect((await POST(post(full))).status).toBe(200);
  // That address has now used most of its share. Another address still has its own.
  expect((await POST(post(full))).status).toBe(429);
  expect((await POST(post(full, "192.0.2.1"))).status).toBe(200);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("defaults the address cap to a tenth of a larger daily cap", async () => {
  const caps: Record<string, string> = {};
  stubConfig({ ERRAND_MODEL_DAILY_CAP_MICRODOLLARS: "20000000" });
  const fetch = stubUpstreams(() =>
    Response.json({ usage: { input_tokens: 10, output_tokens: 10 } }),
  );
  const { POST } = await import("../api/model.ts");
  expect((await POST(post({ ...message, stream: false }))).status).toBe(200);
  for (const [url, init] of fetch.mock.calls) {
    if (String(url) !== "https://redis.example/") continue;
    const [, , , key, , cap] = JSON.parse(String(init.body));
    if (String(key).includes(":address:") && cap !== undefined) caps.address = cap;
  }
  expect(caps).toEqual({ address: "2000000" });
});
