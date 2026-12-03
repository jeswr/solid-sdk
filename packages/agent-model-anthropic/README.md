<!-- AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-model) -->

# @jeswr/agent-model-anthropic

Errand's browser client runs the Anthropic Messages tool loop through a server-side project key.
Both entry points use standard Fetch and Web Streams APIs.

## Browser client

```ts
import { createProxySample } from "@jeswr/agent-model-anthropic/client";

const sample = createProxySample({
  endpoint: "https://model.errand.example/api/model",
  model: "claude-sonnet-4-6",
  system: "Propose actions through the gate-backed tools.",
  fetch: globalThis.fetch.bind(globalThis),
});
```

The package exports `SampleFn`, `SampleMessage`, `SampleTool`, `SampleOptions`,
`ProxySampleOptions`, and `DEFAULT_MODEL` (`claude-sonnet-4-6`). The proxy's allowlist must
include the selected model. Supply the host's Fetch implementation with the `fetch` option.
The client defaults to eight Messages requests per sample with
`maxTokens: 1024` per request. A tool request in the last allowed turn raises a limit error before
any tool in that turn runs. `stream: false` requests JSON. With streaming enabled by default,
`onText({ text })` receives deltas across turns and the returned `text` contains the final turn's
text. The client also accepts a JSON fallback and emits its text blocks via the same callback.

Set `cache: true` in the sample call to add ephemeral breakpoints to the final tool definition
and the system block, when present. The client sends JSON and an optional
`Authorization: Bearer <sessionToken>` header. An optional `signal` on the client or on an
individual call cancels the fetch and prevents further tool dispatch. A tool already in flight
can finish independently. Tool arguments are forwarded unchanged to the app's validators.
Tool results are JSON-serialized into text blocks. Supply only results the model is allowed to see.

## Model proxy

`createModelProxy(config)` returns a `(request: Request) => Promise<Response>` handler.
`path` defaults to `/api/model`, `upstream` defaults to Anthropic's Messages endpoint, and
`anthropicVersion` defaults to `2023-06-01`. Both entry points take a host-supplied
`FetchTransport`, which can be replaced with a mock in tests.

- Exact origins and POST-only CORS govern browser admission. `maxBodyBytes` limits transport
  bytes. Messages admit inline text, custom tool calls, and results containing only strings or
  text blocks. System prompts admit strings and text blocks. Images, documents, external sources
  and provider-hosted tools are rejected. Ephemeral cache markers on admitted blocks and tool
  definitions may use the default TTL or `5m`.
- Optional Messages fields are validated before a spend reservation. Tool choices are
  `auto`, `any`, `none`, or `tool`. The `any` choice requires tools, and `tool` must name a
  supplied tool. Metadata accepts an optional `user_id` of at most 256 UTF-16 code units.
  Temperature must be a number from 0 to 1. Stop sequences allow up to 16 nonempty strings,
  each at most 256 UTF-16 code units.
- Set `rateLimit.ipHeader` to the header your ingress populates from trusted connection data.
  The first IP in that header identifies the bucket. IPv4-mapped addresses share their
  native IPv4 bucket. Other IPv6 addresses share a bucket per /64. Set
  `rateLimit.ipv6PrefixLimit` to also cap requests per IPv6 /48 in the same window.
  Missing or invalid IPs share a bucket. If a bearer token is present, the proxy also applies an IP
  and token-digest limit. `sessionMaxRequests` defaults to `maxRequests`.
- `RateLimitStore.hit(key, windowMs)` atomically records a hit and returns the count in the
  window. `SpendStore.reserve(day, microDollars, capMicroDollars)` atomically reserves capacity
  against the UTC day's total. `SpendStore.adjust(day, deltaMicroDollars)` applies the signed
  difference between usage cost and the original reservation.
- `createUpstashStores({ url, token, fetch, keyPrefix })` returns `{ rateLimitStore, spendStore }`
  backed by Redis REST. Use a shared database and prefix across instances of one deployment.
  Rate entries expire after their first-hit window. Spend keys expire three days after the last
  successful reservation on that UTC day. Built-in memory stores require
  `allowInMemoryStores: true` for local development and tests. They reset on process restart, and
  the memory rate store refuses new buckets when its entry limit is full.
- Model rates are integer microdollars per million tokens for `input`, `output`, `cacheRead`,
  and `cacheWrite`. For example, USD 3 per million is `3000000`. The proxy clamps the requested
  output to `maxTokensCap`. Each request reserves the full configured output cap plus estimated
  input at the highest configured input, cache-read or cache-write price. The estimator uses one
  token per UTF-8 byte of the serialized upstream request plus 1,024 tokens for framing and model
  overhead. Costs round up to the nearest integer microdollar.
- The shared budget returns 429 when the reservation would cross `dailyCapMicroDollars`.
  `maxInFlight` also bounds concurrent admitted requests across IPs and sessions in each proxy
  instance, including streams that are still being metered. Valid usage settles against the
  original UTC day, even if the request ends after midnight. An upstream 4xx refunds the full
  reservation. An upstream 5xx refunds it when the response includes a `request-id`
  header or an Anthropic `api_error` or `overloaded_error` JSON envelope. Gateway errors
  without that evidence, ambiguous transport failures and unreadable success responses
  retain the reservation. Store failures return 503, or a safe SSE error
  after headers have been sent. A failed adjustment closes admission on that instance for
  the UTC day.
- Streaming is enabled by default and requires a host `waitUntil(promise)` hook. The proxy
  registers the metering promise even when the client disconnects. Use `streaming: false` to
  accept JSON requests without a lifetime hook. Completed streams settle using final cumulative
  usage. On an upstream SSE error with valid start usage, the proxy charges the reported input
  and cache usage plus the full output reservation. If the stream is truncated, usage is
  unusable, or metering cannot finish, the original reservation stays in place.

### Threat model

The proxy keeps the project key on the server and sends it only to the configured upstream.
It builds fresh response headers, maps upstream failures to short errors, and holds SSE fragments
that could complete a reflected key. A completed stream suppresses a held text suffix matching
more than four key characters. A tool JSON tail with such a suffix fails the stream.
Non-browser callers can supply their own Origin and session
headers and use the quota available to them. The shared cap bounds the sum of accepted
reservations and settled charges at admission. The input token count is an estimate, and actual
provider charges can exceed the cap if token usage or prices exceed the reservation. Use a
dedicated project key with a provider-side spending limit.

### Vercel example

Place the following in `api/model.ts` in the proxy project. Configure the Upstash REST endpoint
and token as server-side environment variables and set the same deployment prefix in every
instance.

```ts
import { createModelProxy, createUpstashStores } from "@jeswr/agent-model-anthropic/proxy";
import { waitUntil } from "@vercel/functions";

const model = process.env.ERRAND_MODEL_ID ?? "";
const numberFrom = (name: string) => Number(process.env[name] ?? Number.NaN);

const fetch = globalThis.fetch.bind(globalThis);
const { rateLimitStore, spendStore } = createUpstashStores({
  url: process.env.UPSTASH_REDIS_REST_URL ?? "",
  token: process.env.UPSTASH_REDIS_REST_TOKEN ?? "",
  fetch,
  keyPrefix: "errand:model",
});

const handler = createModelProxy({
  apiKey: process.env.ERRAND_MODEL_API_KEY ?? "",
  fetch,
  waitUntil,
  allowedOrigins: (process.env.ERRAND_MODEL_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
  allowedModels: [model],
  maxBodyBytes: 64 * 1024,
  maxTokensCap: 2048,
  maxInFlight: 8,
  maxToolsPerRequest: 12,
  rateLimit: {
    store: rateLimitStore,
    ipHeader: "x-vercel-forwarded-for",
    windowMs: 60_000,
    maxRequests: 20,
    ipv6PrefixLimit: 100,
  },
  spend: {
    store: spendStore,
    dailyCapMicroDollars: numberFrom("ERRAND_MODEL_DAILY_CAP_MICRODOLLARS"),
    prices: {
      [model]: {
        input: numberFrom("ERRAND_MODEL_INPUT_PRICE"),
        output: numberFrom("ERRAND_MODEL_OUTPUT_PRICE"),
        cacheRead: numberFrom("ERRAND_MODEL_CACHE_READ_PRICE"),
        cacheWrite: numberFrom("ERRAND_MODEL_CACHE_WRITE_PRICE"),
      },
    },
  },
});

export default { fetch: handler };
```

Build and test locally from the workspace root with Node 24.

```sh
pnpm --filter @jeswr/agent-model-anthropic run build
pnpm --filter @jeswr/agent-model-anthropic run test
```
