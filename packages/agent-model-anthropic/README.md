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

- Exact origins and POST-only CORS admission limit which browser pages can call the route.
  Request bytes, tool count, model allowlist and clamped `max_tokens` bound individual requests.
  Tools are client-executed custom definitions, keeping provider-hosted tool fees outside the route.
- The first value in the configured IP header identifies the IP bucket. Configure this to a
  header your ingress sets from trusted connection data. The default is `x-forwarded-for`.
  Requests without an IP share a bucket. A bearer token optionally narrows the rate limit further
  using an IP plus token-digest bucket. `sessionMaxRequests` defaults to `maxRequests`.
- `RateLimitStore.hit(key, windowMs)` atomically records a hit. `SpendStore.add(day, microDollars)`
  atomically adds spend and returns the new total. A zero add reads the UTC day's total.
  Memory stores reset when the process restarts. Configure shared atomic stores in a deployment
  with multiple instances or cold starts.
- Price each allowed model in integer microdollars per million tokens for `input`, `output`,
  `cacheRead` and `cacheWrite`. For example, USD 3 per million is `3000000`.
  Use the highest applicable cache-write rate if multiple TTLs are enabled. Charges use the
  provider's usage counters and round up to the nearest microdollar. Streaming combines the
  start counters with cumulative deltas and records the charge before forwarding the terminal
  event. Metering continues if a caller stops reading, while the host keeps the invocation alive.
- Once accounted usage reaches `dailyCapMicroDollars`, new requests return 429. Unusable usage
  on a successful upstream response closes the budget by writing the cap to the store. A store
  failure returns 503, or emits a safe SSE error after headers have been sent. A failed charge
  also closes admission for the current instance for the UTC day.

### Threat model

The proxy keeps the project key on the server and sends it only to the configured upstream.
It builds fresh response headers and maps upstream failures to short errors. CORS protects
browser callers. Other HTTP clients can supply their own Origin and session headers, and a
determined client within the rate limit can use up the budget. The daily cap gates admission
after spend is recorded. Concurrent requests already accepted can bring usage above the cap.
Use a dedicated project key with a provider-side spending limit to bound charges across
instances, network failures, and function timeouts.

### Vercel example

Place the following in `api/model.ts` in the proxy project. The example uses memory stores for
a local or single-instance test. For a shared deployment, provide implementations backed by
the same durable store across instances.

```ts
import {
  createMemoryRateLimitStore,
  createMemorySpendStore,
  createModelProxy,
} from "@jeswr/agent-model-anthropic/proxy";

const model = process.env.ERRAND_MODEL_ID ?? "";
const numberFrom = (name: string) => Number(process.env[name] ?? Number.NaN);

const handler = createModelProxy({
  apiKey: process.env.ERRAND_MODEL_API_KEY ?? "",
  fetch: globalThis.fetch.bind(globalThis),
  allowedOrigins: (process.env.ERRAND_MODEL_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
  allowedModels: [model],
  maxBodyBytes: 64 * 1024,
  maxTokensCap: 2048,
  maxToolsPerRequest: 12,
  rateLimit: {
    store: createMemoryRateLimitStore(),
    ipHeader: "x-vercel-forwarded-for",
    windowMs: 60_000,
    maxRequests: 20,
  },
  spend: {
    store: createMemorySpendStore(),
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
