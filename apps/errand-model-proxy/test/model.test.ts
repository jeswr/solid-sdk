// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-proxyapp)
import { EventEmitter, once } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
import {
  apiKey,
  endpoint,
  finish,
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
  ERRAND_MODEL_CACHE_READ_PRICE: ["1.5"],
  ERRAND_MODEL_CACHE_WRITE_PRICE: ["9007199254740992"],
  UPSTASH_REDIS_REST_URL: [
    "https://",
    "redis.example",
    "http://redis.example",
    "https:/redis.example",
    "https://secret@redis.example",
    "https://redis.example?x=1",
    "https://redis.example#",
  ],
  UPSTASH_REDIS_REST_TOKEN: [" ", `\r\n${redisToken}`, "bad,token"],
};

it.each(
  Object.entries(malformed),
)("fails closed for missing or malformed %s", async (name, values) => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  for (const value of [undefined, ...values]) {
    stubConfig({ [name]: value });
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

it("keeps the initial configuration for the lifetime of the module", async () => {
  stubConfig();
  const { OPTIONS } = await import("../api/model.ts");
  vi.stubEnv("ERRAND_MODEL_ORIGINS", "https://later.example");
  expect((await OPTIONS(preflight("https://later.example"))).status).toBe(403);
  const response = await OPTIONS(preflight(origin));
  expect(response.status).toBe(204);
  expect(response.headers.get("access-control-allow-origin")).toBe(origin);
});

it("registers metering with the invocation context and uses the shared stores and configured limits", async () => {
  stubConfig({ VERCEL: "1" });
  const fetch = stubUpstreams(
    () => new Response(start + finish, { headers: { "content-type": "text/event-stream" } }),
  );
  const { POST } = await import("../api/model.ts");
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

  const [rate, prefix, reserve, upstream, settle] = fetch.mock.calls;
  expect(fetch).toHaveBeenCalledTimes(5);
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
  ["rate", "/64", 21],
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

it("suppresses an API key reflected by the model", async () => {
  stubConfig();
  stubUpstreams(() =>
    Response.json({
      content: [{ type: "text", text: apiKey }],
      usage: { input_tokens: 2, output_tokens: 3 },
    }),
  );
  const { POST } = await import("../api/model.ts");
  const response = await POST(post({ ...message, stream: false }));
  expect(response.status).toBe(502);
  expect(await response.text()).not.toContain(apiKey);
});
