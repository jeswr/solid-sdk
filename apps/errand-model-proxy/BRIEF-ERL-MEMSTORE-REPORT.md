<!-- AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-memstore) -->

# Errand model proxy memory stores

The proxy selects its quota stores once at startup. When both Upstash variables are set, the existing HTTPS URL and bearer token checks apply, and the rate and spend counters are shared across instances. A partial or invalid Redis configuration returns a generic 503, even with the memory opt-in. This prevents a configuration error or Redis outage from silently weakening shared enforcement.

When both Upstash variables are unset, `ERRAND_MODEL_ALLOW_MEMORY_STORES=1` enables the existing in-memory rate and spend stores. This requires an explicit choice to use per-instance budgets. The proxy enforces 20 requests per minute per IP, including the existing IPv6 grouping and prefix limits, and reserves against the configured UTC-day cap before contacting Anthropic. Memory counters reset at instance restart and traffic across instances can exceed them in aggregate. Before deploying, set the hard monthly spend cap on the Anthropic workspace that owns the dedicated proxy key.

## Public API and local use

`POST /api/model` accepts admitted Anthropic Messages requests and `OPTIONS /api/model` handles preflight. The new runtime setting is `ERRAND_MODEL_ALLOW_MEMORY_STORES`. See the configuration table and build steps in the [proxy README](README.md).

Run the checks from the workspace root with the installed Node 24 toolchain.

```sh
export PATH=/opt/node24/bin:$PATH
npx turbo run lint build typecheck test --filter=@jeswr/app-errand-model-proxy...
pnpm run lint:root
```

## Verification

- The filtered Turbo gate passed all 9 tasks, including 36 proxy app tests and 123 Anthropic package tests. Both store modes streamed through the bundled Vercel handler and registered metering with the invocation context.
- Root lint passed, including the SDK layer, codegen, RDF discipline, and app duplication guards. Biome reported 10 existing environment-variable warnings in root scripts. Turbo reported nonblocking warnings about a workspace dependency cycle and a read-only filesystem.
- Temporary copies of the handler verified that the tests caught bypasses of the opt-in, either missing Redis setting, blank Redis settings, Redis precedence, the rate limit, and the daily cap. Error tests exercised a reflected Anthropic key and upstream failures containing fake credentials and verified generic public responses.

## Limits and open questions

Verification used local fixtures and mocked upstreams. The actual Anthropic workspace spend setting and hosted behavior are deployment checks. There are no open implementation questions.
