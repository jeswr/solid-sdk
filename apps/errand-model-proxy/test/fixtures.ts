// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-proxyapp)
import { vi } from "vitest";

export const origin = "https://errand.example";
export const endpoint = "https://model.example/api/model";
export const apiKey = "fake-anthropic-key-for-tests";
export const redisToken = "fake-redis-token-for-tests";
export const requestContext = Symbol.for("@vercel/request-context");

const settings = {
  ERRAND_MODEL_API_KEY: apiKey,
  ERRAND_MODEL_ID: "claude-test-model",
  ERRAND_MODEL_ORIGINS: `${origin}, https://other-errand.example:8443`,
  ERRAND_MODEL_DAILY_CAP_MICRODOLLARS: "1000000",
  ERRAND_MODEL_INPUT_PRICE: "3000000",
  ERRAND_MODEL_OUTPUT_PRICE: "15000000",
  ERRAND_MODEL_CACHE_READ_PRICE: "300000",
  ERRAND_MODEL_CACHE_WRITE_PRICE: "3750000",
  ERRAND_MODEL_ADDRESS_DAILY_CAP_MICRODOLLARS: undefined,
  ERRAND_MODEL_RATE_PER_MINUTE: undefined,
  UPSTASH_REDIS_REST_URL: "https://redis.example",
  UPSTASH_REDIS_REST_TOKEN: redisToken,
  ERRAND_MODEL_ALLOW_MEMORY_STORES: undefined,
  VERCEL: undefined,
  VERCEL_ENV: undefined,
  VERCEL_URL: undefined,
  NODE_ENV: "test",
};

export const model = settings.ERRAND_MODEL_ID;
export const memoryConfig = {
  UPSTASH_REDIS_REST_URL: undefined,
  UPSTASH_REDIS_REST_TOKEN: undefined,
  ERRAND_MODEL_ALLOW_MEMORY_STORES: "1",
};

export function stubConfig(
  overrides: Partial<Record<keyof typeof settings, string | undefined>> = {},
) {
  for (const [name, value] of Object.entries({ ...settings, ...overrides }))
    vi.stubEnv(name, value);
  vi.stubGlobal(requestContext, undefined);
}

export function preflight(from = origin) {
  return new Request(endpoint, {
    method: "OPTIONS",
    headers: { origin: from, "access-control-request-method": "POST" },
  });
}

export const message = {
  model,
  max_tokens: 4000,
  messages: [{ role: "user", content: "Hello" }],
  stream: true,
};

export function post(body: Record<string, unknown> = message, ip = "2001:db8::1") {
  return new Request(endpoint, {
    method: "POST",
    headers: {
      origin,
      "content-type": "application/json",
      "x-vercel-forwarded-for": ip,
    },
    body: JSON.stringify(body),
  });
}

export function event(payload: Record<string, unknown>) {
  return `event: ${payload.type}\ndata: ${JSON.stringify(payload)}\n\n`;
}

export const start = event({ type: "message_start", message: { usage: { input_tokens: 2 } } });
export const finish =
  event({ type: "message_delta", usage: { output_tokens: 3 } }) + event({ type: "message_stop" });

export function stubUpstreams(
  upstream: () => Response | Promise<Response>,
  redis = (_key: string) => 1,
) {
  const fetch = vi.fn((url: string | URL, init: RequestInit) => {
    const headers = new Headers(init.headers);
    switch (String(url)) {
      case "https://redis.example/":
        if (headers.get("authorization") !== `Bearer ${redisToken}` || headers.has("x-api-key"))
          throw new Error("Unexpected Redis credentials");
        return Promise.resolve(Response.json({ result: redis(JSON.parse(String(init.body))[3]) }));
      case "https://api.anthropic.com/v1/messages":
        if (headers.get("x-api-key") !== apiKey || headers.has("authorization"))
          throw new Error("Unexpected Anthropic credentials");
        return Promise.resolve(upstream());
      default:
        throw new Error("Unexpected upstream URL");
    }
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
