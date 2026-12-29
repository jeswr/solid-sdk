<!-- AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-proxyapp) -->

# Errand model proxy lane report

## Delivered

- The private `@jeswr/app-errand-model-proxy` app serves `POST /api/model` for Anthropic Messages JSON and SSE and `OPTIONS /api/model` for CORS preflight. The Web-standard handlers live in `api/model.ts`. The production route returns 404 for other paths. The suite inventory and the Anthropic package's Vercel example link to the app.
- The app validates runtime configuration once per instance. Invalid settings produce a generic 503 without credentials or configuration details. The four model price variables from the original README example are required to calculate spend reservations. The startup checks admit only serialized HTTPS origins and an HTTPS Redis REST endpoint.
- Admission uses shared Upstash counters for the per-IP and IPv6 prefix rates and the UTC-day spend cap. Each request is subject to the model allowlist, the 64 KiB body and 12-tool caps, the 2,048-token output cap, and the instance concurrency limit of eight. The app resolves Vercel's request context during invocation so stream metering can finish after disconnect. A missing hook blocks admission on Vercel. Local runs can stream with a no-op hook.
- The Vercel Build Output API v3 script emits one Node.js 24 function, a production target, and exact routing with `X-Robots-Tag: noindex`. The Node wrapper applies its byte limit before calling the proxy and pipes response chunks with backpressure.

## Run and verify

```sh
export PATH=/opt/node24/bin:$PATH
npx turbo run lint build typecheck test --filter=@jeswr/app-errand-model-proxy...
pnpm run lint:root
pnpm --filter @jeswr/app-errand-model-proxy run build:vercel /tmp/errand-model-proxy
```

- The scoped Turbo gate passed all nine tasks. The app passed 24 tests and `@jeswr/agent-model-anthropic` passed 123. App tests use mocked Anthropic and Redis upstreams and exercise the generated Node bundle.
- Standalone root lint passed, including SDK layers, codegen, RDF discipline and app duplication. Turbo reported read-only filesystem warnings while writing its shared cache. Root guards passed in the sandbox.
- The prebuilt command produced `.vercel/output/config.json`, `builds.json`, and `functions/api/model.func` with its function metadata and bundled handler.

## Integration handoff

- The root `pnpm-lock.yaml` is outside the lane's write scope. An isolated `pnpm install --offline` generated the app importer. Local verification used links to the workspace package and the installed `esbuild@0.28.1`. The orchestrator needs to record the importer in the shared lockfile for frozen installs. Turbo reported the missing importer and still ran both projects successfully.
- Hosted Vercel, live Anthropic, and Upstash behavior remain unverified. Deployment requires the dedicated project and runtime settings listed in `README.md`.
