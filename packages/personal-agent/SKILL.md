---
name: personal-agent
description: Use when maintaining the imported personal-agent M1 and September pilot, its Reader/Actor/outbox split, synthetic bindings, credentials seams, dashboard, and triage until extraction into agent-* packages.
---
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->

# Personal-agent import

This package preserves the pilot while later tasks extract its modules. Keep the existing
public exports (`.`, `./reader`, `./actor`, `./outbox`, `./pod`, `./pilot`) and CLI entry points.
Do not combine the Reader, Actor, and credential-holding executor trust boundaries.

Use injected fetch, token providers, clocks, stores, and synthetic calendars in tests.
A test that listens on 127.0.0.1 or starts a child process declares it with `needs("listen")`
or `needs("spawn")` from `src/test-support/requires.ts`. A missing capability then fails with
the probed reason. `AWP_TEST_SANDBOXED=1` records such tests as not run, only for an EPERM or EACCES
denial, and lists them in the run summary; it is never a silent skip (README, "Tests in a sandbox"). Permission tests hold
for root and non-root accounts: root ignores file modes, so make a path unusable in a way
that applies to every account.
Never run provisioning or live provider scripts as verification. Send paths stay dry-run by
default. Do not read a real credential store or invoke a model provider.

The workspace owns pnpm, Biome, TypeScript, Vitest 4, and the lockfile. Build dependency
packages first, then run this package's lint, build, typecheck, test, and test:coverage scripts.
Coverage measures all non-test TypeScript under `src/`. The manifest is `securityCritical` because
the agent holds credentials and bridges channels; that flag sets the review rules and does not
claim coverage. No thresholds are enforced yet.

The colocated `LOCAL-HANDOFF.md` and `docs/` describe the imported implementation. Agent design
and extraction sequencing remain with the program design; A-011 removed `src/triage/typesafe.ts` and disabled hosted pilot triage.
Use agent-model-gateway for model calls; never run live providers as verification.

`mirrorPublish.inlined` is empty because tsc preserves runtime imports and declarations.
Every workspace dependency needs an explicit mirror SHA when publishing is authorized.
Never hand-edit mirrors or commit `dist/` here.
