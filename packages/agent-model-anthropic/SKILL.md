---
name: agent-model-anthropic
description: Use when connecting Errand's sampling tools to Claude through a browser-safe Messages client and hosting the project key behind a fetch-native model proxy.
---
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-model) -->

# Anthropic model client and proxy

- Import `createProxySample({ endpoint, model, fetch })` from `@jeswr/agent-model-anthropic/client`.
  Pass the returned `SampleFn` to the app's live core. Supply a public proxy URL and, if
  needed, a session token. Keep tool validation and execution in the app.
- Import `createModelProxy(config)` from `@jeswr/agent-model-anthropic/proxy` in the server
  entry point. Pass it a project key, host fetch transport, exact origins, priced models,
  a trusted `rateLimit.ipHeader`, and rate, concurrency and spend limits. Supply a host
  `waitUntil` hook, or set `streaming: false` for JSON-only requests.
- Use `createUpstashStores({ url, token, fetch, keyPrefix })` for shared atomic rate and spend
  counters. The spend store uses `reserve` before upstream calls and `adjust` to settle usage.
  For local tests, use the memory stores with `allowInMemoryStores: true`.
- Pass a request's `signal` to the sampler, and pass `onText` to receive incremental text.

See the [README](README.md) for the Vercel handler shape, pricing units, and budget behavior.
