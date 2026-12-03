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
