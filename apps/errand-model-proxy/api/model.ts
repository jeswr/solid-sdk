// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-proxyapp)
import {
  createMemoryRateLimitStore,
  createMemorySpendStore,
  createModelProxy,
  createUpstashStores,
  estimateReservation,
  type FetchTransport,
  type ModelParams,
} from "@jeswr/agent-model-anthropic/proxy";

export const modelPath = "/api/model";
export const maxBodyBytes = 64 * 1024;
const maxTokensCap = 2048;

const onVercel = process.env.VERCEL === "1";
const requestContextSymbol = Symbol.for("@vercel/request-context");
type RequestContext = { waitUntil?: (promise: Promise<void>) => void };
const runtime = globalThis as typeof globalThis & {
  [requestContextSymbol]?: { get?: () => RequestContext | undefined };
};

function currentContext() {
  return runtime[requestContextSymbol]?.get?.();
}

function waitUntil(promise: Promise<void>) {
  const context = currentContext();
  if (typeof context?.waitUntil === "function") context.waitUntil(promise);
  else if (onVercel) throw new Error("Model proxy unavailable");
}

/**
 * Server-owned thinking per model. claude-sonnet-5-5 runs adaptive thinking when the field is
 * omitted; `between_tools` turns off up-front thinking within the 2,048-token output cap. The
 * model still returns progress-update thinking blocks between tool calls, which the client
 * echoes back and the proxy admits.
 */
const modelParams: Readonly<Record<string, ModelParams>> = {
  "claude-sonnet-5-5": { thinking: { type: "between_tools" } },
};

/** Room for the server-owned fields the proxy adds to an admitted body. */
const modelParamBytes = 256;

function invalidConfiguration(): never {
  throw new Error("Model proxy unavailable");
}

function integer(value: string | undefined, minimum: number) {
  if (!value || !/^\d+$/.test(value)) return invalidConfiguration();
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < minimum) return invalidConfiguration();
  return number;
}

/** Any sign of a hosted or production runtime. Memory stores are for local use only. */
function deployed(env: NodeJS.ProcessEnv): boolean {
  return (
    Boolean(env.VERCEL) ||
    Boolean(env.VERCEL_ENV) ||
    Boolean(env.VERCEL_URL) ||
    env.NODE_ENV === "production"
  );
}

/** An optional integer setting: the default when unset, otherwise within [minimum, maximum]. */
function optionalInteger(
  value: string | undefined,
  fallback: number,
  minimum: number,
  maximum: number,
) {
  if (value === undefined) return fallback;
  const number = integer(value, minimum);
  return number <= maximum ? number : invalidConfiguration();
}

function configureStores(env: NodeJS.ProcessEnv, fetch: FetchTransport) {
  const redisUrl = env.UPSTASH_REDIS_REST_URL;
  const redisToken = env.UPSTASH_REDIS_REST_TOKEN;
  if (redisUrl === undefined && redisToken === undefined) {
    if (env.ERRAND_MODEL_ALLOW_MEMORY_STORES !== "1") return undefined;
    if (deployed(env)) {
      // Per-instance counters reset on every cold start, so the daily cap would not hold.
      console.error(
        "Errand model proxy: In-memory quota stores are refused on a deployed instance. " +
          "Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN.",
      );
      return undefined;
    }
    return {
      rateLimitStore: createMemoryRateLimitStore(),
      spendStore: createMemorySpendStore(),
      allowInMemoryStores: true,
    };
  }

  // Require the pair and reject ambiguous URLs before assigning the Redis bearer token.
  if (!redisUrl || !/^https:\/\/[^/@\s\\?#]+(?:\/[^\s\\?#]*)?$/.test(redisUrl)) return undefined;
  if (!redisToken || !/^[A-Za-z0-9._~+/-]+=*$/.test(redisToken)) return undefined;
  return {
    ...createUpstashStores({ url: redisUrl, token: redisToken, fetch, keyPrefix: "errand:model" }),
    allowInMemoryStores: false,
  };
}

function configure(env: NodeJS.ProcessEnv) {
  try {
    const apiKey = env.ERRAND_MODEL_API_KEY;
    const model = env.ERRAND_MODEL_ID;
    const origins = env.ERRAND_MODEL_ORIGINS;
    // The API key must fit its outbound header. Keep the provider key format opaque.
    if (!apiKey || !/^[\x21-\x7e]+$/.test(apiKey)) return undefined;
    if (!model || !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(model) || !origins) return undefined;

    const allowedOrigins = origins.split(",").map((origin) => origin.trim());
    // Match the browser's serialized origin exactly and reject the entire list on a typo.
    if (
      !allowedOrigins.every(
        (origin) => origin.startsWith("https://") && new URL(origin).origin === origin,
      )
    )
      return undefined;

    // A zero rate would leave that usage unpriced; the proxy also rejects cache writes priced
    // below input.
    const input = integer(env.ERRAND_MODEL_INPUT_PRICE, 1);
    const price = {
      input,
      output: integer(env.ERRAND_MODEL_OUTPUT_PRICE, 1),
      cacheRead: integer(env.ERRAND_MODEL_CACHE_READ_PRICE, 1),
      cacheWrite: integer(env.ERRAND_MODEL_CACHE_WRITE_PRICE, input),
    };
    const dailyCapMicroDollars = integer(env.ERRAND_MODEL_DAILY_CAP_MICRODOLLARS, 1);
    // One address (IPv4 address or IPv6 /48) may hold at most this share of the day's budget. The
    // default leaves room for one request of the largest admitted size, which a tenth of a small
    // daily cap would refuse all day. (Numbers like 1e20 grow when the body is written again, so
    // a request made mostly of those can still be refused.)
    const addressDailyCapMicroDollars = optionalInteger(
      env.ERRAND_MODEL_ADDRESS_DAILY_CAP_MICRODOLLARS,
      Math.min(
        dailyCapMicroDollars,
        Math.max(
          Math.floor(dailyCapMicroDollars / 10),
          estimateReservation(maxBodyBytes + modelParamBytes, maxTokensCap, price),
        ),
      ),
      1,
      dailyCapMicroDollars,
    );
    const maxRequests = optionalInteger(env.ERRAND_MODEL_RATE_PER_MINUTE, 10, 1, 60);

    const params = Object.hasOwn(modelParams, model) ? modelParams[model] : undefined;
    const fetch = globalThis.fetch.bind(globalThis);
    const stores = configureStores(env, fetch);
    if (!stores) return undefined;
    return createModelProxy({
      path: modelPath,
      apiKey,
      fetch,
      waitUntil,
      allowedOrigins,
      allowedModels: [model],
      ...(params ? { modelParams: { [model]: params } } : {}),
      maxBodyBytes,
      maxTokensCap,
      maxInFlight: 8,
      maxToolsPerRequest: 12,
      allowInMemoryStores: stores.allowInMemoryStores,
      rateLimit: {
        store: stores.rateLimitStore,
        ipHeader: "x-vercel-forwarded-for",
        windowMs: 60_000,
        maxRequests,
        ipv6PrefixLimit: 100,
      },
      spend: {
        store: stores.spendStore,
        dailyCapMicroDollars,
        addressDailyCapMicroDollars,
        prices: { [model]: price },
      },
    });
  } catch {
    // Parser exceptions and store initialization errors stay in the server process.
    return undefined;
  }
}

const handler = configure(process.env);
export const modelConfigured = handler !== undefined;

async function handle(request: Request): Promise<Response> {
  try {
    if (handler && (!onVercel || typeof currentContext()?.waitUntil === "function")) {
      return await handler(request);
    }
  } catch {
    // All errors reaching the app boundary get the same public response.
  }
  return new Response("Model proxy unavailable", {
    status: 503,
    headers: { "cache-control": "no-store" },
  });
}

export const POST = handle;
export const OPTIONS = handle;
export default { fetch: handle };
