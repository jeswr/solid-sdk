<!-- AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-model) -->

# Errand real model lane report

Bead sst-erl.2. Added the security-critical `@jeswr/agent-model-anthropic` workspace package and its `suite.json` entry. The package has zero dependencies. Verification used mock transports.

## Public API

- `@jeswr/agent-model-anthropic/client` exports `createProxySample(options)`, the structural `SampleFn` and tool types, `FetchTransport`, and `DEFAULT_MODEL`. Pass `{ endpoint, model, fetch }` to the factory. The sampler handles JSON and SSE, passes unchanged model arguments to the app's tool validators, executes tools sequentially, and returns safe tool errors to the model. It stops dispatch on abort, delivers intermediate text through `onText`, and returns the final turn's text. The eight-request default leaves the last request for a final model reply.
- `@jeswr/agent-model-anthropic/proxy` exports `createModelProxy(config)`, the store and configuration types, and the two in-memory store factories. The handler accepts a project key from the host and enforces exact-origin CORS, path and method, JSON byte and tool limits, a model allowlist, an output-token cap, and trusted IP and optional hashed-session rate limits. It forwards allowlisted fields and charges UTC daily spend from JSON or cumulative SSE usage. It returns safe errors for upstream failures and reflects neither upstream headers nor the key. Both factories take explicit Fetch transports to satisfy the agent layer guard.
- The [README](README.md) includes a Vercel Web Handler example and covers host configuration, pricing units and budget behavior.

## Local commands

Use Node 24 with `export PATH=/opt/node24/bin:$PATH`.

```sh
pnpm --filter @jeswr/agent-model-anthropic run build
pnpm --filter @jeswr/agent-model-anthropic run test
npx turbo run lint build typecheck test --filter=@jeswr/agent-model-anthropic...
pnpm run lint:root
```

## Verification

- Package lint, build, and typecheck passed in the lane. Vitest passed 41 tests across two files. Both built package subpaths resolved through their exports. The README's Vercel handler example passed a Node smoke test against a mocked upstream.
- `check:sdk-layers`, `check:codegen`, `check:rdf-discipline`, and `check:app-duplication` passed directly in the lane.
- Both requested gates in the lane stopped at `check:skills` because the required package `SKILL.md` adds an index entry. Regenerating `skills/INDEX.md` falls outside the lane's paths.
- The scoped Turbo gate passed all five tasks, and standalone `pnpm run lint:root` passed in a temporary workspace copy with the regenerated index and an empty lockfile importer. Root lint's icon-button suite passed 20 tests. Turbo warned about the existing agent workspace dependency cycle and the temporary copy's missing Git metadata. The original lockfile separately passed an offline frozen lockfile check.

## Integration and open questions

- Regenerate the shared skills index when integrating this package and rerun the gates on the combined worktree. Live Anthropic and Vercel verification belong to deployment.
- Hosting still needs exact app origins, enabled models and rates, a trusted IP header, daily and rate quotas, and a choice of shared rate and spend stores. The in-memory example stores last for one process. The spending ceiling blocks new admissions based on accounted usage, so an already admitted request can finish above the cap.

## Fix 1

| Review finding | Change | Regression coverage |
| --- | --- | --- |
| 1. External content and cache TTL | Strict admission for message and system blocks preserves inline text, custom tool calls and text-only tool results. Allowlisted fields exclude external sources, provider-hosted tools and cache TTLs above five minutes. The README distinguishes body bytes from estimated token cost. | Rejects URL images, file and base64 documents, server-tool blocks, nested result sources, invalid result bodies and one-hour cache markers in messages, system, tools and the top level before calling upstream. Accepts a normal multi-tool turn with five-minute caching. |
| 2. Concurrent budget overshoot | Atomically reserves each request's estimated input at the highest configured input rate plus the full configured output cap. Settles usage against the admission day's reservation. `maxInFlight` caps concurrent requests across all IPs and sessions in one proxy instance until metering finishes. | Two proxies sharing a spend store cannot both acquire the last reservation. Checks the reservation formula, actual-use refund, UTC rollover, cross-IP concurrency saturation and slot release. |
| 3. Aborted stream metering | Streaming requires a host `waitUntil` hook at construction. The registered metering promise survives browser cancellation. Incomplete usage retains the reservation. The Vercel example uses `@vercel/functions`. | Construction requires the hook. A paused stream registers the promise, retains budget during cancellation and settles when upstream usage arrives. An unread stream also settles. |
| 4. Instance-local stores | Added shared Upstash Redis REST stores with Lua-backed atomic reserve, signed adjustment via `INCRBY`, and a fixed-window rate counter. Redis credentials and returned errors are filtered. Built-in memory stores require explicit opt-in. | Mock REST checks the exact scripts, single-command reservation, concurrent admission, signed integer adjustment, day scoping, TTLs, fixed rate windows and generic errors. Both built-in memory stores are tested individually for opt-in. |
| 5. Ingress header and rate buckets | Requires a trusted IP header. IPv6 buckets use /64 prefixes. The bounded memory store fails closed on new keys at capacity and sweeps expired entries. | Checks missing configuration, requests with only `x-forwarded-for`, equivalent IPv6 spellings and separate prefixes, and capacity without eviction of active keys. |
| 6. Split key reflection | Holds SSE frames that contribute to a possible key prefix until subsequent text resolves it. Preserves wire order and also guards split tool JSON. | Checks that neither fragment of a key is sent across deltas or text blocks and that split tool JSON is suppressed. With Fix 2, a completing stream releases held text prefixes of up to four characters and suppresses longer prefixes. |
| 7. Upstream SSE error cost | With valid start usage, an explicit upstream error settles at reported input and cache usage plus the full output reservation. Errors without start usage and truncated streams retain the original request reservation. | Checks the exact partial charge after a start event, reservation retention before a start or on truncation, and subsequent admission against the same day's remaining capacity. |

### Public API and verification

Import `createModelProxy` and `createUpstashStores({ url, token, fetch, keyPrefix })` from
`@jeswr/agent-model-anthropic/proxy`. Pass the returned `rateLimitStore` and `spendStore`
to the handler. A custom spend store implements `reserve(day, amount, cap)` and
`adjust(day, delta)` in integer microdollars. The proxy requires `maxInFlight` and
`rateLimit.ipHeader`. Configure `waitUntil` for streaming or set `streaming: false`.
For development with memory stores, set `allowInMemoryStores: true`. See the
[README](README.md) for the Vercel handler and pricing configuration.

Use Node 24 with `export PATH=/opt/node24/bin:$PATH` and run from the workspace root.

```sh
npx turbo run lint build typecheck test --filter=@jeswr/agent-model-anthropic --cache-dir=/tmp/errand-model-turbo-cache --concurrency=2
pnpm run lint:root
node scripts/check-skills.mjs
```

- Scoped Turbo gate passed all five tasks using a temporary cache because the default cache
  directory is read-only. Package Vitest passed 76 tests across three files with at most two
  fork workers. Turbo reported the existing agent workspace dependency cycle.
- Standalone root lint passed, including SDK layers, codegen, RDF discipline and duplication.
  The root icon-button guard passed 20 tests. No root guard was blocked by Git permissions.
- The package skill was updated. Ran `check-skills.mjs --write` in a temporary workspace copy
  with the changed skill, compared the regenerated index byte-for-byte, and ran
  `node scripts/check-skills.mjs` successfully in the lane (112 skills).
- Twelve isolated mutations each triggered a regression failure. The mutations exercised the
  block allowlist, TTL limit, reservation and concurrency limits, lifetime hook, Redis reserve
  script, memory opt-in, IP header, IPv6 bucketing, map capacity, key holdback and SSE error cost.
- Deployment verification remains open. The sandbox denied the optional Redis Unix-socket smoke
  test, so Redis verification used mocked REST. Vercel, Upstash and Anthropic were unverified live.
  The input reservation uses a conservative token estimate, and the concurrency cap is per proxy
  instance. Shared Redis enforces the daily budget and rate limits across instances.

## Fix 2

- Definite upstream non-2xx HTTP responses release the entire reservation on the admission
  day. Thrown sends, unknown HTTP status and unreadable successful responses retain it.
  A refund write failure closes admission for that day on the proxy instance. Regression
  tests cover 400, 401, 429, 500 and 529, verify the full adjustment and subsequent admission,
  and check the ambiguous and failed-write paths.
- The proxy checks tool choices, metadata, temperature and stop sequences before reserving
  spend. Named choices must match an admitted tool. The proxy allows up to 256 UTF-16 code
  units for `metadata.user_id` and up to 16 nonempty stop sequences of up to 256 code units
  each. Regression tests check malformed values, both bounds, and round-trip forwarding of
  valid values.
- A completing SSE stream strips a held text suffix longer than four key characters while
  preserving surrounding text and event order. A long tail in tool JSON fails the stream
  to prevent altered tool input from reaching the client. Tests cover the four-character
  boundary, prefixes split across frames, a later fragment that resolves the possible match,
  and a long tool JSON tail.
- `createModelProxy` now accepts optional `rateLimit.ipv6PrefixLimit`, a positive integer
  for the /48 cap in the same window as the /64 cap. Native and IPv4-mapped representations
  share the same IPv4 bucket. Tests verify both forms, independent IPv4 addresses, both IPv6
  limits, and rejection of invalid configuration.

Run the checks from the workspace root with Node 24.

```sh
export PATH=/opt/node24/bin:$PATH
npx turbo run lint build typecheck test --filter=@jeswr/agent-model-anthropic --concurrency=2 --cache-dir=/tmp/errand-model-turbo-cache
VITEST_MAX_WORKERS=2 pnpm run lint:root
node scripts/check-skills.mjs
```

- Before the fixes, 37 regression cases failed in the focused proxy suite. The scoped
  Turbo gate then passed all five tasks, with 116 package tests across three files and
  at most two Vitest workers. The built proxy subpath imported successfully and its
  declarations include `ipv6PrefixLimit`. Turbo reported the existing workspace dependency cycle.
- Standalone root lint passed, including SDK layers, codegen, RDF discipline, app duplication,
  and the 20 icon-button tests. The skills check passed with 112 skills. Git permissions
  caused no guard failures.
- Verification used mock upstreams. Deployment still needs a host-selected /48 threshold
  if the optional limit is enabled, and live upstream behavior remains unverified.
