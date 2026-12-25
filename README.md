# solid-sdk

The **@jeswr Solid suite workspace** — reusable TypeScript SDK packages plus the private
applications that consume them, consolidated into one pnpm + Turborepo workspace.

The workspace contains 119 packages and 24 applications. `suite.json` records the inventory.
The original forty packages and thirteen applications were imported with full git history.
Maintainer-directed additions include `@jeswr/synthetic-rdf`, `@jeswr/solid-seed`, and
[`@jeswr/ldp-container`](packages/ldp-container/README.md), the shared security-critical
LDP listing helper (sst-8xm.7). The listing helper has no mirror repository configured.
Libraries live in `packages/`; deployables live in `apps/` and use `workspace:*` for every SDK
dependency that exists here. Mirror publishing (`--execute`) first ran on
2026-07-15, for `guarded-fetch`, `rdf-serialize` and `solid-vc`. The package design,
inventory, and phased migration plan live in
[`decisions/0001-monorepo-architecture.md`](decisions/0001-monorepo-architecture.md).

## Why a monorepo

Every project previously carried its own repo checklist (review hook, lint/typecheck/test
gate, `ignore-scripts` supply-chain posture, lockfile, committed `dist/`). Cross-package
changes were O(N) commits + O(N) sha-repins. Here the conventions are applied **once**:

- **pnpm workspaces** (`packages/*`, `apps/*`, nested `apps/*/web`, `tools/*`) — one
  content-addressed store and one lockfile; internal deps are `workspace:*`.
- **One cached gate:** `pnpm run gate` uses Turbo's affected package graph; dependency builds run
  first, then typechecks and tests. `pnpm run gate:full` verifies every project.
- **`ignore-scripts=true`** (`.npmrc`): no dependency lifecycle script ever runs. Before
  adding any dependency: `pnpm run check:packages <name>`.
- **`dist/` is NOT committed here** — package output is built fresh and published to mirrors;
  app output is deployable but never published as a package.

## How `github:` installs keep working — mirrors

Consumers install `github:jeswr/<pkg>#<sha>` under `ignore-scripts=true`, which needs a
committed `dist/` in a repo named `jeswr/<pkg>`. npm cannot install a subdirectory of a git
repo, so the monorepo itself can never be the install target. Instead:

- Each package's **original repo becomes a read-only mirror**, published by
  [`scripts/mirror-publish.mjs`](scripts/mirror-publish.mjs): built `dist/` + rewritten
  `package.json` + README + LICENSE (+ any other literal `files`-array artifact, e.g.
  solid-bookmark's subpath-exported TTL), committed with a
  `Mirror-Of: jeswr/solid-sdk@<sha>` trailer.
- **Existing pins never break**: old shas resolve forever (mirror repos are never deleted),
  new shas appear only via mirror publishes. There is no flag-day; consumers repoint on
  their normal cadence.
- npm publishing (changesets, independent versions) is the deferred end-state; mirrors are
  the bridge until the npm org login exists.

Run `node scripts/mirror-publish.mjs <pkg>` for a dry-run plan; `--execute` publishes.
The script accepts only `packages/<pkg>`, rejects private packages, and is fail-closed: clean tree,
full gate pass, deterministic
rebuild byte-compare, and a publicly-resolvable monorepo sha are all preconditions.

## Working here

<!-- AUTHORED-BY GPT-6.3-Astra (OpenAI Codex) -->
See [`AGENTS.md`](AGENTS.md) for the repo charter (conventions, merge rules, provenance).
Package imports happen per the phased plan in `decisions/0001`; application histories are grafted
under `apps/<slug>` and remain private deployables.

Local `pnpm run gate` and `pnpm run gate:full` omit the notification relay's `test:e2e`
and `test:redis-live` jobs. CI runs both on affected changes and full runs. Before pushing
relay changes, run the [two live checks](apps/notification-relay/README.md#testing) separately.

Nightly and manual CI runs include the Suite's visual checks in
`mcr.microsoft.com/playwright:v1.61.1-noble`. Use the same image to check or refresh the
[Linux screenshot baselines](apps/suite/e2e/visual/__screenshots__/README.md).

<!-- AUTHORED-BY Codex GPT-6 -->

The ten Vite web apps are published together at
[jeswr.github.io/solid-sdk](https://jeswr.github.io/solid-sdk/) by the Pages workflow.
Only `apps/suite` keeps Vercel git deployments, on `main`. See
[deployment locations and setup](docs/deployment.md) for every app and local build commands.

<!-- AUTHORED-BY Codex GPT-5 -->
## Agent skills

Reusable agent guidance lives with the code it describes:

- A skill for a workspace package is [`packages/<package>/SKILL.md`](packages/solid-dpop/SKILL.md).
  Keeping it beside the implementation makes API and security guidance reviewable in the same
  change as the package. The `fetch-rdf` skill is
  [`packages/fetch-rdf/SKILL.md`](packages/fetch-rdf/SKILL.md).
- Cross-cutting guidance is in [`skills/<skill>/SKILL.md`](skills/solid-server-matrix/SKILL.md).
  This also temporarily holds guidance for external suite packages that have not yet been imported
  into this workspace (`@solid/object` and Client Identifier Documents). Move such a skill beside its
  package when that package joins the monorepo.

Every skill has trigger-oriented YAML frontmatter and a concise body. Update the relevant skill when
a package's public API, security boundary, or recommended workflow changes; avoid copying package
guidance back into a central catch-all document.

<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->
[`skills/INDEX.md`](skills/INDEX.md) lists every shared and package skill. After editing skills, run
`pnpm run check:skills --write` to regenerate it. `pnpm run check:skills` validates frontmatter,
names, descriptions, the 500-line body budget, relative links, local user paths, and secret patterns;
it also rejects a missing or stale index. This read-only check runs in `lint:root`.
Shared skill companion files and package `references/` are scanned too. Links are checked locally
without fetching external URLs; fragments and query strings do not affect file resolution.

For apps using the storage SDK, start with [Solid and LWS differences](skills/lws-vs-solid/SKILL.md),
which routes to the five package skills. The older notifications and reactive-authentication skills
route to `pod-notifications` and `pod-auth`; package skills govern the implemented APIs.

After building those packages and their dependencies, run
`node scripts/check-sdk-skill-examples.mjs` to typecheck their TypeScript examples against public
exports. W13 distribution uses the same canonical skill names in both `~/.claude/skills/` and
`~/.codex/skills/`; real-home sync is a separate reviewed step, with validation in a temporary home.
