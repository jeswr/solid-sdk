<!-- AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-model) -->

# @jeswr/agent-model-anthropic

Errand's browser client runs the Anthropic Messages tool loop through a server-side project key.
Both entry points use standard Fetch and Web Streams APIs.

## Browser client

```ts
import { createProxySample } from "@jeswr/agent-model-anthropic/client";

const sample = createProxySample({
  endpoint: "https://model.errand.example/api/model",
  model: "claude-sonnet-5-5",
  system: "Propose actions through the gate-backed tools.",
  fetch: globalThis.fetch.bind(globalThis),
});
```

The package exports `SampleFn`, `SampleMessage`, `SampleTool`, `SampleOptions`,
`ProxySampleOptions`, and `DEFAULT_MODEL` (`claude-sonnet-5-5`). The proxy's allowlist must
include the selected model. Supply the host's Fetch implementation with the `fetch` option.
The client defaults to eight Messages requests per sample with
`maxTokens: 2048` per request (thinking counts toward it). A tool request in the last allowed turn raises a limit error before
any tool in that turn runs. `stream: false` requests JSON. With streaming enabled by default,
`onText({ text })` receives deltas across turns and the returned `text` contains the final turn's
text. The client also accepts a JSON fallback and emits its text blocks via the same callback.
Each assistant turn goes back to the model unchanged, as the Messages API requires during tool
use: the client accumulates streamed `thinking_delta` and `signature_delta` events, keeps
`redacted_thinking` blocks, and rejects a thinking block that ends without a signature. Thinking
text is never passed to `onText`.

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
  text blocks. Assistant messages also admit the `thinking` (`type`, `thinking`, `signature`)
  and `redacted_thinking` (`type`, `data`) blocks the model returned, each field at most 32 KiB
  and without cache markers; their bytes count toward the reservation like any other input. System prompts admit strings and text blocks. Images, documents, external sources
  and provider-hosted tools are rejected. Ephemeral cache markers on admitted blocks and tool
  definitions may use the default TTL or `5m`.
- Optional Messages fields are validated before a spend reservation. Tool choices are `auto`
  or `none`: the current models reject forced tool use. Metadata accepts an optional `user_id`
  of at most 256 UTF-16 code units. Stop sequences allow up to 16 nonempty strings, each at
  most 256 UTF-16 code units. `temperature`, `thinking`, `output_config` and other fields are
  dropped.
- `modelParams` fixes `thinking` (`adaptive` or `between_tools`) and `output_config.effort`
  (`low`, `medium` or `high`) per allowed model; callers cannot set either. For
  `claude-sonnet-5-5`, `{ thinking: { type: "between_tools" } }` turns off up-front thinking;
  the model still returns progress-update `thinking` blocks between tool calls, which the
  client sends back.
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
- Model rates are positive integer microdollars per million tokens for `input`, `output`,
  `cacheRead`, and `cacheWrite`; `cacheWrite` must be at least `input`. For example, USD 3 per million is `3000000`. The proxy clamps the requested
  output to `maxTokensCap`. Each request reserves the full configured output cap plus estimated
  input at the highest configured input, cache-read or cache-write price. The estimator uses one
  token per UTF-8 byte of the serialized upstream request plus 1,024 tokens for framing and model
  overhead. Costs round up to the nearest integer microdollar.
- The shared budget returns 429 when the reservation would cross `dailyCapMicroDollars`.
  With `addressDailyCapMicroDollars` set, each address (IPv4 address or IPv6 /48) first
  reserves against its own UTC-day budget under the store key `<day>:address:<digest>`; the
  proxy returns that share if the global reservation fails and settles both on completion.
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

The [Errand model proxy app](../../apps/errand-model-proxy/README.md) implements this setup.
Its [Web handler](../../apps/errand-model-proxy/api/model.ts) uses exact HTTPS origins, shared
Upstash counters, and Vercel's request context for streaming metering. The app README lists
runtime settings and commands for building the prebuilt Vercel function.

Build and test locally from the workspace root with Node 24.

```sh
pnpm --filter @jeswr/agent-model-anthropic run build
pnpm --filter @jeswr/agent-model-anthropic run test
```
