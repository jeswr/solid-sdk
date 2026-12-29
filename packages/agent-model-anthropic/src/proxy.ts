// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-model)
import {
  estimateReservation,
  isMemoryStore,
  type ModelPrice,
  type RateLimitStore,
  type SpendStore,
  UsageMeter,
  validPrice,
} from "./budget.js";
import {
  BodyTooLarge,
  type FetchTransport,
  isPositiveInteger,
  isRecord,
  mediaType,
  readUtf8,
} from "./protocol.js";
import {
  customTool,
  inlineText,
  type ModelParams,
  validCacheControl,
  validMessage,
  validMessageOptions,
  validModelParams,
} from "./proxy-request.js";
import { type FinishSpend, meteredStream } from "./proxy-stream.js";

export {
  createMemoryRateLimitStore,
  createMemorySpendStore,
  estimateReservation,
  type ModelPrice,
  type RateLimitStore,
  type SpendStore,
} from "./budget.js";
export type { FetchTransport } from "./protocol.js";
export type { ModelParams } from "./proxy-request.js";
export { createUpstashStores, type UpstashStoreConfig } from "./upstash.js";

export interface ProxyRateLimit {
  store: RateLimitStore;
  windowMs: number;
  maxRequests: number;
  /** The hosting ingress must set this header from trusted connection information. */
  ipHeader: string;
  sessionMaxRequests?: number;
  /** Optional maximum per IPv6 /48 in the same window as the per-/64 limit. */
  ipv6PrefixLimit?: number;
}

export interface ProxySpend {
  store: SpendStore;
  dailyCapMicroDollars: number;
  /**
   * Optional UTC-day cap per client address (IPv4 address, IPv6 /48), at most the daily cap.
   * It is reserved and settled alongside the global budget, so one address cannot hold the
   * whole day's budget.
   */
  addressDailyCapMicroDollars?: number;
  prices: Readonly<Record<string, ModelPrice>>;
}

export interface ModelProxyConfig {
  apiKey: string;
  allowedOrigins: readonly string[];
  allowedModels: readonly string[];
  /**
   * Server-owned `thinking` and `output_config.effort` per allowed model. Callers can never
   * set either field; a model without an entry runs with the API's defaults.
   */
  modelParams?: Readonly<Record<string, ModelParams>>;
  maxTokensCap: number;
  maxToolsPerRequest: number;
  maxBodyBytes: number;
  maxInFlight: number;
  rateLimit: ProxyRateLimit;
  spend: ProxySpend;
  allowInMemoryStores?: boolean;
  /** Defaults to true. Streaming requires a host hook that extends invocation lifetime. */
  streaming?: boolean;
  waitUntil?: (promise: Promise<void>) => void;
  path?: string;
  upstream?: string | URL;
  anthropicVersion?: string;
  fetch: FetchTransport;
  now?: () => Date;
}

const allowedFields = [
  "model",
  "messages",
  "system",
  "tools",
  "tool_choice",
  "max_tokens",
  "stream",
  "stop_sequences",
  "metadata",
] as const;
const allowedHeaders = ["content-type", "authorization"];
const headerName = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const encoder = new TextEncoder();
const upstreamError = "Model upstream failed.";
const budgetError = "Model budget is unavailable.";

function invalidConfig(): never {
  throw new Error("Invalid model proxy configuration.");
}

function responseHeaders(origin?: string): Headers {
  const headers = new Headers({
    "cache-control": "no-store",
    vary: "Origin, Access-Control-Request-Method, Access-Control-Request-Headers",
  });
  if (origin) headers.set("access-control-allow-origin", origin);
  return headers;
}

function errorResponse(headers: Headers, status: number, message: string): Response {
  return Response.json({ error: message }, { status, headers });
}

async function isProviderRejection(response: Response): Promise<boolean> {
  const { status, headers, body } = response;
  if (status >= 400 && status < 500) return true;
  if (status < 500 || status >= 600) return false;
  if (headers.get("request-id")?.trim()) return true;
  if (!body) return false;
  try {
    const value: unknown = JSON.parse(await readUtf8(body, AbortSignal.timeout(2_000), 16_384));
    return (
      isRecord(value) &&
      value.type === "error" &&
      isRecord(value.error) &&
      (value.error.type === "api_error" || value.error.type === "overloaded_error") &&
      typeof value.error.message === "string"
    );
  } catch {
    return false;
  }
}

function preflight(request: Request, headers: Headers): Response {
  const proposed = request.headers.get("access-control-request-headers");
  const requested =
    proposed
      ?.toLowerCase()
      .split(",")
      .map((header) => header.trim()) ?? [];
  if (
    request.headers.get("access-control-request-method") !== "POST" ||
    requested.some((header) => !allowedHeaders.includes(header))
  ) {
    return errorResponse(headers, 403, "Preflight is not allowed.");
  }
  headers.set("access-control-allow-methods", "POST");
  headers.set("access-control-allow-headers", allowedHeaders.join(", "));
  return new Response(null, { status: 204, headers });
}

function ipBuckets(header: string | null): { ip: string; ipv6Prefix?: string } {
  const ip = header?.split(",", 1)[0]?.trim() ?? "";
  if (/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(ip)) {
    return { ip: ip.split(".").every((part) => Number(part) <= 255) ? ip : "unknown" };
  }
  if (!ip.includes(":") || !/^[\da-f:.]+$/i.test(ip)) return { ip: "unknown" };
  try {
    // The URL parser canonicalizes IPv6 spelling, including IPv4-embedded addresses.
    const address = new URL(`http://[${ip}]/`).hostname.slice(1, -1);
    if (/^::ffff:[\da-f]+:[\da-f]+$/.test(address)) {
      const octets = address
        .split(":")
        .slice(-2)
        .flatMap((part) => {
          const pair = Number.parseInt(part, 16);
          return [pair >>> 8, pair & 255];
        });
      return { ip: octets.join(".") };
    }
    const [left, right] = address.split("::");
    const head = left ? left.split(":") : [];
    const tail = right ? right.split(":") : [];
    const prefix = [...head, ...Array<string>(8 - head.length - tail.length).fill("0"), ...tail];
    return {
      ip: `${prefix.slice(0, 4).join(":")}::/64`,
      ipv6Prefix: `${prefix.slice(0, 3).join(":")}::/48`,
    };
  } catch {
    return { ip: "unknown" };
  }
}

async function hitRateLimit(config: ProxyRateLimit, ...bucket: string[]): Promise<number> {
  const hits = await config.store.hit(JSON.stringify(bucket), config.windowMs);
  if (!isPositiveInteger(hits)) throw new Error("Invalid rate limit count.");
  return hits;
}

async function withinRateLimit(
  request: Request,
  config: ProxyRateLimit,
  { ip, ipv6Prefix }: { ip: string; ipv6Prefix?: string },
): Promise<boolean> {
  if ((await hitRateLimit(config, ip)) > config.maxRequests) return false;
  if (
    ipv6Prefix !== undefined &&
    config.ipv6PrefixLimit !== undefined &&
    (await hitRateLimit(config, ipv6Prefix)) > config.ipv6PrefixLimit
  ) {
    return false;
  }

  const token = /^Bearer ([^\s,]+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token) return true;
  const hashedToken = await sha256Hex(token);
  const sessionHits = await hitRateLimit(config, ip, hashedToken);
  return sessionHits <= (config.sessionMaxRequests ?? config.maxRequests);
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The spend-store key for one address's share of a UTC day. Addresses are not stored raw. */
async function addressDay(day: string, address: string): Promise<string> {
  return `${day}:address:${(await sha256Hex(address)).slice(0, 32)}`;
}

function upstreamUrl(value: string | URL): string {
  try {
    const url = new URL(value);
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (
      (url.protocol === "https:" || (loopback && url.protocol === "http:")) &&
      !url.username &&
      !url.password
    )
      return url.href;
  } catch {
    // URL errors can contain user info from a misconfigured endpoint.
  }
  return invalidConfig();
}

function upstreamHeaders(apiKey: string, version: string): Headers {
  try {
    return new Headers({
      "x-api-key": apiKey,
      "anthropic-version": version,
      "content-type": "application/json",
    });
  } catch {
    return invalidConfig();
  }
}

export function createModelProxy(
  config: ModelProxyConfig,
): (request: Request) => Promise<Response> {
  const {
    apiKey,
    allowedOrigins,
    allowedModels,
    modelParams = {},
    maxTokensCap,
    maxToolsPerRequest,
    maxBodyBytes,
    maxInFlight,
    rateLimit,
    spend,
    allowInMemoryStores,
    streaming = true,
    waitUntil,
    path = "/api/model",
    upstream = "https://api.anthropic.com/v1/messages",
    anthropicVersion = "2023-06-01",
    fetch: send,
    now = () => new Date(),
  } = config;
  if (
    !apiKey ||
    typeof send !== "function" ||
    /\s/.test(apiKey) ||
    !anthropicVersion ||
    !path.startsWith("/") ||
    typeof rateLimit.ipHeader !== "string" ||
    !headerName.test(rateLimit.ipHeader) ||
    typeof streaming !== "boolean" ||
    (streaming && typeof waitUntil !== "function") ||
    (allowInMemoryStores !== true &&
      (isMemoryStore(rateLimit.store) || isMemoryStore(spend.store))) ||
    ![
      maxTokensCap,
      maxBodyBytes,
      maxInFlight,
      rateLimit.maxRequests,
      rateLimit.windowMs,
      spend.dailyCapMicroDollars,
    ].every(isPositiveInteger) ||
    !Number.isSafeInteger(maxToolsPerRequest) ||
    maxToolsPerRequest < 0 ||
    (rateLimit.sessionMaxRequests !== undefined &&
      !isPositiveInteger(rateLimit.sessionMaxRequests)) ||
    (rateLimit.ipv6PrefixLimit !== undefined && !isPositiveInteger(rateLimit.ipv6PrefixLimit)) ||
    (spend.addressDailyCapMicroDollars !== undefined &&
      (!isPositiveInteger(spend.addressDailyCapMicroDollars) ||
        spend.addressDailyCapMicroDollars > spend.dailyCapMicroDollars))
  ) {
    return invalidConfig();
  }
  const target = upstreamUrl(upstream);
  const outboundHeaders = upstreamHeaders(apiKey, anthropicVersion);
  const origins = new Set(allowedOrigins);
  const prices = new Map<string, ModelPrice>();
  for (const model of allowedModels) {
    const price = Object.hasOwn(spend.prices, model) ? spend.prices[model] : undefined;
    if (!model || !validPrice(price)) return invalidConfig();
    prices.set(model, { ...price });
  }
  const serverParams = new Map<string, Record<string, unknown>>();
  if (!isRecord(modelParams)) return invalidConfig();
  for (const [model, params] of Object.entries(modelParams)) {
    if (!prices.has(model) || !validModelParams(params)) return invalidConfig();
    serverParams.set(model, {
      ...(params.thinking ? { thinking: { type: params.thinking.type } } : {}),
      ...(params.effort ? { output_config: { effort: params.effort } } : {}),
    });
  }

  let blockedThroughDay = "";
  let inFlight = 0;
  const encodedKey = JSON.stringify(apiKey).slice(1, -1);

  return async (request) => {
    const origin = request.headers.get("origin");
    if (!origin || !origins.has(origin) || origin === "null" || origin.includes(apiKey)) {
      return errorResponse(responseHeaders(), 403, "Origin is not allowed.");
    }
    const headers = responseHeaders(origin);
    if (new URL(request.url).pathname !== path)
      return errorResponse(headers, 404, "Model route not found.");
    if (request.method === "OPTIONS") return preflight(request, headers);
    if (request.method !== "POST") {
      headers.set("allow", "POST, OPTIONS");
      return errorResponse(headers, 405, "Method is not allowed.");
    }
    if (mediaType(request.headers) !== "application/json") {
      return errorResponse(headers, 415, "Expected a JSON request.");
    }

    const buckets = ipBuckets(request.headers.get(rateLimit.ipHeader));
    try {
      if (!(await withinRateLimit(request, rateLimit, buckets))) {
        return errorResponse(headers, 429, "Model rate limit reached.");
      }
    } catch {
      return errorResponse(headers, 503, "Model rate limit is unavailable.");
    }

    let body: unknown;
    try {
      body = request.body
        ? JSON.parse(await readUtf8(request.body, request.signal, maxBodyBytes))
        : undefined;
    } catch (error) {
      return error instanceof BodyTooLarge
        ? errorResponse(headers, 413, "Model request is too large.")
        : errorResponse(headers, 400, "Invalid JSON request.");
    }
    if (
      !isRecord(body) ||
      !isPositiveInteger(body.max_tokens) ||
      !Array.isArray(body.messages) ||
      !body.messages.every(validMessage) ||
      (body.system !== undefined && !inlineText(body.system)) ||
      (body.stream !== undefined && typeof body.stream !== "boolean") ||
      (body.stream === true && !streaming) ||
      Object.hasOwn(body, "source") ||
      !validCacheControl(body.cache_control)
    ) {
      return errorResponse(headers, 400, "Invalid model request.");
    }
    const price = typeof body.model === "string" ? prices.get(body.model) : undefined;
    if (!price) return errorResponse(headers, 403, "Model is not allowed.");
    if (
      body.tools !== undefined &&
      (!Array.isArray(body.tools) ||
        body.tools.length > maxToolsPerRequest ||
        !body.tools.every(customTool))
    ) {
      return errorResponse(headers, 400, "Invalid or too many model tools.");
    }
    if (!validMessageOptions(body)) {
      return errorResponse(headers, 400, "Invalid model request.");
    }

    if (inFlight >= maxInFlight)
      return errorResponse(headers, 429, "Model concurrency limit reached.");
    inFlight++;
    let streamingInFlight = false;
    try {
      const admitted = Object.fromEntries(
        allowedFields.filter((name) => Object.hasOwn(body, name)).map((name) => [name, body[name]]),
      );
      admitted.max_tokens = Math.min(body.max_tokens, maxTokensCap);
      Object.assign(admitted, serverParams.get(body.model as string));

      let day: string;
      let reserved: number;
      let outboundBody: string;
      let addressKey: string | undefined;
      const addressCap = spend.addressDailyCapMicroDollars;
      try {
        outboundBody = JSON.stringify(admitted);
        reserved = estimateReservation(
          encoder.encode(outboundBody).byteLength,
          maxTokensCap,
          price,
        );
        day = now().toISOString().slice(0, 10);
        if (day <= blockedThroughDay) return errorResponse(headers, 503, budgetError);
        if (addressCap !== undefined) {
          // IPv6 callers can rotate through a /48 cheaply, so the address budget uses the /48.
          const key = await addressDay(day, buckets.ipv6Prefix ?? buckets.ip);
          const own = await spend.store.reserve(key, reserved, addressCap);
          if (own === false) {
            return errorResponse(headers, 429, "Daily model budget for this address reached.");
          }
          if (own !== true) return errorResponse(headers, 503, budgetError);
          addressKey = key;
        }
        // A failed write refuses the request like a full budget does, and returns the share below.
        const accepted = await spend.store
          .reserve(day, reserved, spend.dailyCapMicroDollars)
          .catch(() => undefined);
        if (accepted !== true) {
          // Return the address share; if that write fails the address stays over-counted.
          if (addressKey !== undefined) await spend.store.adjust(addressKey, -reserved);
          return accepted === false
            ? errorResponse(headers, 429, "Daily model budget reached.")
            : errorResponse(headers, 503, budgetError);
        }
      } catch {
        return errorResponse(headers, 503, budgetError);
      }

      const finishSpend: FinishSpend = async (cost) => {
        try {
          const delta = cost - reserved;
          if (delta !== 0) {
            await spend.store.adjust(day, delta);
            if (addressKey !== undefined) await spend.store.adjust(addressKey, delta);
          }
          return true;
        } catch {
          // An accounting write failure closes admission for this instance for the day.
          if (day > blockedThroughDay) blockedThroughDay = day;
          return false;
        }
      };

      let response: Response;
      try {
        response = await send(target, {
          method: "POST",
          headers: new Headers(outboundHeaders),
          body: outboundBody,
          redirect: "error",
        });
      } catch {
        return errorResponse(headers, 502, upstreamError);
      }
      if (!response.ok) {
        const refundable = await isProviderRejection(response);
        void response.body?.cancel().catch(() => undefined);
        // A gateway error can arrive after the provider accepted the request.
        if (refundable && !(await finishSpend(0))) {
          return errorResponse(headers, 503, budgetError);
        }
        const status = response.status >= 400 && response.status < 600 ? response.status : 502;
        return errorResponse(headers, status, "Model upstream rejected the request.");
      }

      if (mediaType(response.headers) === "text/event-stream") {
        if (body.stream !== true || !waitUntil || !response.body) {
          void response.body?.cancel().catch(() => undefined);
          return errorResponse(headers, 502, upstreamError);
        }
        const stream = meteredStream(response.body, apiKey, price, maxTokensCap, finishSpend);
        streamingInFlight = true;
        const metering = stream.done.finally(() => {
          inFlight--;
        });
        try {
          waitUntil(metering);
        } catch {
          void stream.body.cancel().catch(() => undefined);
          return errorResponse(headers, 503, budgetError);
        }
        headers.set("content-type", "text/event-stream");
        return new Response(stream.body, { headers });
      }

      let cost: number;
      let json: string;
      try {
        const value: unknown = await response.json();
        if (!isRecord(value) || value.type === "error")
          throw new Error("Invalid upstream response.");
        const meter = new UsageMeter();
        meter.observe(value.usage);
        cost = meter.cost(price);
        json = JSON.stringify(value);
      } catch {
        return errorResponse(headers, 502, upstreamError);
      }
      if (!(await finishSpend(cost))) return errorResponse(headers, 503, budgetError);
      if (json.includes(encodedKey)) return errorResponse(headers, 502, upstreamError);

      headers.set("content-type", "application/json");
      return new Response(json, { headers });
    } finally {
      if (!streamingInFlight) inFlight--;
    }
  };
}
