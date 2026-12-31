<!-- AUTHORED-BY Claude Fable 5 -->
<!-- AUTHORED-BY GPT-6.3-Astra (OpenAI Codex) -->

# AGENTS.md — solid-sdk

> A README for coding agents. `CLAUDE.md` is a symlink to this file. This charter inherits
> the suite-wide conventions (see `prod-solid-server/AGENTS.md` for the canonical set:
> namespace rule, RDF discipline, provenance trailers, roborev review flow, tracker rules)
> and adds only what is specific to this monorepo.

## What this is

The **@jeswr Solid suite workspace**: the single home for the suite's reusable TypeScript
packages and deployable applications. Publishable libraries live in `packages/`; private
deployables live in `apps/` and consume the SDK through workspace dependencies. The package
design + inventory + phasing lives in:
[`decisions/0001-monorepo-architecture.md`](decisions/0001-monorepo-architecture.md)
(imported from `prod-solid-server/decisions/0022`, the ADR of record).

**Current state:** 124 workspace packages and 24 applications are present. The original
forty packages and thirteen applications were imported with full history; later workspace
additions are inventoried in `suite.json`. Maintainer-directed packages include
`@jeswr/synthetic-rdf`, `@jeswr/solid-seed`, and the shared security-critical LDP listing
helper `@jeswr/ldp-container` (bead sst-8xm.7). The latter has no mirror repository configured.
The codegen rev-3 packages `@jeswr/model-runtime` and `@jeswr/federation-codegen` were imported
with full history (bead sst-ild.4; design of record `decisions/0003-domain-model-codegen.md`).
`@jeswr/solid-listening` was imported with full history as codegen Phase M (bead sst-ild.7.3).
`@jeswr/solid-scheduling` was imported with full history as codegen Phase S (bead sst-ild.7.5); its task and calendar build/parse run on a generated core.
The browser extension (`apps/extension`, `@jeswr/app-extension`) was imported with full history
from `jeswr/solid-suite-extension`. Mirror publishing first ran on
2026-07-15 (`guarded-fetch`, `rdf-serialize` and `solid-vc`). A mirror was published from here only
if its history has a commit with a `Mirror-Of:` trailer, so check that before relying on one. Do
not import further packages outside the phased package plan or explicit maintainer direction.

## The model in four rules

1. **pnpm suite workspace.** `packages/*` contains publishable libraries; `apps/*` contains
   canonical private applications; nested Vite deployables remain in `apps/*/web`; tooling lives
   in `tools/*`. App names are `@jeswr/app-<slug>` except App Store (`@jeswr/app-store`). Internal
   deps are `workspace:*` — never `github:` pins between workspace members. One lockfile
   (`pnpm-lock.yaml`); workspace guards reject app-local locks, non-private apps, naming drift,
   non-workspace SDK edges, `git+ssh://` and scp-style GitHub lockfile entries.
   `check:app-workspace` compares `suite.json` with manifest names and paths in both
   directions. The package inventory also includes the concord-models, answerable-spec,
   storage-conformance, test-shop, webarena-bench and fetch-rdf-engine-tests tools. The counts above
   exclude tools and nested web projects.
2. **`dist/` is never committed here.** It is gitignored and built fresh. The committed-dist
   convention lives in the **mirrors** (rule 3). Biome, Vitest, and Turbo come from the root.
3. **Mirror publishing keeps every `github:jeswr/<pkg>#<sha>` pin working.**
   `scripts/mirror-publish.mjs <pkg>` builds the package (and its workspace deps) and
   publishes { rewritten `package.json`, `dist/`, README (with the read-only banner),
   LICENSE, plus any other literal `files`-array artifact (e.g. solid-bookmark's
   subpath-exported TTL) } to the package's ORIGINAL `jeswr/<pkg>` repo (`Mirror-Of:`
   trailer). Dry-run is the default; `--execute` pushes. Mirrors are **never hand-edited**;
   publishing runs in topological order (`--dep-sha` pins for non-inlined workspace deps;
   an esbuild-inlined dep may be declared in `mirrorPublish.inlined` and dropped from the
   mirror manifest — but ONLY when the emitted `.d.ts` is also self-contained. A package
   whose declarations import the dep's types keeps it NON-inlined and pins it via
   `--dep-sha`, even if the JS is bundled: solid-openid-client's declarations import
   solid-dpop types, so its mirror keeps a pinned `@jeswr/solid-dpop` dep exactly as the
   standalone repo always declared it — roborev finding on 6c3e609). Old consumer pins
   resolve forever. Mirror and future npm publishing are packages-only; apps are private and
   never published. npm publish (changesets, independent versions) is deferred (`needs:user`).
4. **One Turbo gate:** `pnpm run gate` runs lint, dependency-first build, typecheck, and test for
   packages affected relative to `main` plus their dependents, with local caching. Use
   `pnpm run gate:full` at session close and before mirror publishing. Build precedes typecheck/test
   because dist is not committed and workspace `.d.ts` resolution needs built output. CI has two
   workflows. `checks.yml` runs on a pull request: only what the change can break, nearest first, on
   a fixed number of machines (`scripts/check-plan.mjs`; its summary says what it left out).
   A lock file that only gives projects in `tools/` that nothing else uses some dependencies that the
   workspace already has counts as a change to those tools. Any other change to it reaches everything.
   `gate.yml` runs everything each night and by hand. A push to `main` runs only deployments and the
   golden-data check, so a red nightly run is fixed before other work. In `gate.yml` each heavy test
   suite has its own runner and `rest` takes every other package; a package moved into a heavy shard must be
   excluded from `rest` in the same change. roborev
   reviews every commit (`.roborev.toml`: codex / gpt-5.6-sol, min severity low); read verdicts
   and address findings.

A pull request that touches the Suite runs unit tests by what they import (`scripts/suite-tests.mjs`)
and browser specs by app (`scripts/browser-specs.mjs`: the smoke files, then the specs of the apps the
change reaches, on a desktop and a phone). A new app spec under `apps/suite/e2e` is picked up by its
folder or by the addresses it opens, with no list to edit. Whole parts of `gate.yml` run on a pull
request only when their own files change (`parts` in the plan). The nightly run is planned by
`scripts/gate-plan.mjs`. Its Suite jobs run every spec, and the live journeys
(`apps/suite/e2e/live`: sign-up, every app that keeps data, and sharing, on a production build beside a real
Community Solid Server over HTTPS), and the Tasks integration on a separate writable CSS root. Changes limited to
the Tasks CSS harness select only `tasks-css` for delivery. Changes to the shared components or their
pages compare pictures too; `.github/workflows/visual-baselines.yml` draws them again in the image
that checks them, and `apps/suite/e2e/visual/__screenshots__/README.md` says how. Scheduled and manual runs
cover all six width/theme combinations, the `next dev` CSS scenarios, visual checks in the pinned Playwright image
and Home request capabilities. A manual run's `only` input, a pattern of job names, runs one part of
that set. Relay changes run `test:redis-live` and `test:e2e` on
separate CI runners. Local `pnpm run gate` and `pnpm run gate:full` omit both jobs.
The `rest` shard also runs the Issues tests against a local CSS when Issues is affected.
Run the [relay checks](apps/notification-relay/README.md#testing) separately.
Each delivery job records counts and skipped scenarios in its summary and saves a
`delivery-*` artifact. The extension workflow checks Home's writers on Suite changes
because the relative import is outside Turbo's dependency graph.

<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->
`pnpm run check:sdk-layers` (also part of `lint:root`) runs `scripts/check-sdk-layers.mjs`
against the `dependencies`, `peerDependencies`, and `optionalDependencies` of workspace
package, app (including `apps/*/web`), and tool manifests, enforcing ADR-001 D1 and its
2026-10-25 amendment. Apps cannot depend directly
on `@sparq-org/sparq` or the `@jeswr/storage-client/solid` and `/lws` backends;
`@jeswr/storage-client` may depend only on `@jeswr/storage-capabilities`, `@jeswr/fetch-rdf`,
`@jeswr/rdf-serialize`, `@jeswr/guarded-fetch`, `@solid/object`, `@rdfjs/wrapper`, and `n3`;
`@jeswr/pod-auth` cannot depend on `@jeswr/storage-client`. In storage-client and pod-auth
manifests, and for restricted package keys (including subpaths) in any scanned manifest,
the guard accepts only `workspace:*`, `workspace:^`, `workspace:~`,
`workspace:<semver range>`, and plain semver ranges. Aliases, paths, other protocols,
and tags fail with "unsupported dependency spec for a layered package" without printing
their specs. Layer rules apply to the dependency key. Unrestricted manifests' unrelated
dependencies are ignored.
It reports violating manifest paths, fields, and dependency names. Development
dependencies and source import restrictions are outside this manifest check's scope.
Fixture tests run through `pnpm run test:root`; `--root <directory>` selects
an isolated workspace for testing the script.

`pnpm run check:codegen` (also part of `lint:root`) runs `scripts/check-codegen.mjs`: every
`packages/*` or `apps/*` project that commits a generated model (`src/generated/codegen.lock.json`)
must have a `codegen` script that runs `@jeswr/federation-codegen` into `src/generated`, a
`workspace:` dependency on the generator (so Turbo re-runs the project when the generator
changes), and a drift test that runs `pnpm run codegen --out <tmp>` and compares every
generated file byte-for-byte. Fixture tests are in `test/check-codegen.test.mjs`.

<!-- AUTHORED-BY Codex GPT-6 -->
`pnpm run check:publish` builds the packages, packs each one that is not private and runs
`publint --strict` and `attw` on the tarball (`scripts/check-publish.mjs`; about a minute after the
build). It is not part of the gate: run it after changing a package's `exports`, `files` or build
output, and before mirror publishing. Exceptions live in the script with a reason, and one that is
no longer needed fails the run. Fixture tests are in `test/check-publish.test.mjs`.

A change to `docs/specs/agent/` or to the vocabulary of `packages/agent-reference` can make the
text, the figures or the Lean data that `tools/answerable-spec` generates out of date.
`pnpm --filter @jeswr/answerable-spec check` says so, and `write` updates them
(`tools/answerable-spec/README.md`). `.github/workflows/answerable-spec.yml` runs the check and
builds the proofs.

**Code-quality gates.** `pnpm run check:rdf-discipline` and `pnpm run check:app-duplication`
run in `lint:root`. They ratchet hand-built RDF in app source and normalized logic copied
across apps or between apps and libraries, using committed `scripts/*-baseline.json` files.
New violations, increased counts and new duplicate clusters fail. Reduced or removed debt
passes with a note that the baseline can shrink; `pnpm run <check> --update-baseline` records
reductions and RDF file moves. Adding fingerprints, paths or counts to a baseline requires
`--update-baseline --accept-new`, which prints every accepted increase. RDF exceptions
require a same-line `// rdf-discipline-allow: <reason>` comment on a violation; unused or
empty exceptions fail, and exception counts are ratcheted per file.
Duplication uses 120-token windows (`--window` overrides this for fixtures), ignores imports,
pure type declarations, parentheses and whitespace-only JSX, and filters data-heavy windows.
It reports source ranges and ratchets location counts per path rather than token lengths;
extract shared logic into `packages/*`. Suite sub-apps count as separate projects.
Both guards scan app `src/` and `scripts/` trees; duplication also scans package `src/` trees.
They exclude declarations, `src/generated/`, test/spec files, `__tests__` and `__fixtures__`.
Test/fixture/build/out directory names are excluded only outside `src/`; summaries count
skipped source paths. Both accept `--root` for isolated fixtures in
`test/check-{rdf-discipline,app-duplication}.test.mjs`.

<!-- AUTHORED-BY Codex GPT-5 -->
## Local agent skills

Treat this repository as a local skill catalog in addition to any globally installed skills:

- Before working on a package, check `packages/<name>/SKILL.md`. When it exists and the task
  touches that package's documented surface, read it completely before acting.
- For cross-cutting work, scan `skills/*/SKILL.md` frontmatter descriptions for a matching
  trigger and read every matching skill completely before acting.
- Package-local skills take precedence for package API details; top-level skills supply shared
  workflows and guidance for suite packages not yet imported here.

This routing is mandatory because colocated skills are intentionally kept beside their code rather
than copied into a global agent configuration. Keep the README's skill-layout note and this routing
rule in sync when the layout changes.

Agent personas for application development live in [`.claude/agents/`](.claude/agents/) —
canonical here, discovered via each skill's `## Agent persona` section. Leads spawn them with
scoped briefs per the runbook in `.claude/agents/solid-app-orchestration.md` (specialists over
disjoint path sets; persona files omit `model:` so specialists inherit the session model).
The roborev and beads practices are documented as consent-gated skills
(`skills/roborev-review`, `skills/beads-tracking`) — ask the user before installing either
in a repo whose charter does not already mandate it; where beads is adopted, follow-up work
is filed as beads, never markdown TODOs. Consuming app repos copy the persona files down
with a canonical-source header pointing back here; edit upstream first, then refresh the
copies.

## Merge rule (path-disjoint relaxation — proposed in ADR §9.2)

Branches whose diffs touch **disjoint `packages/<name>` / `apps/<slug>` path sets** may merge
without a full inter-merge re-gate. Two that pass alone but break together show in the nightly run.
The full-workspace gate still runs at session close and **always before any mirror publish**. Branches touching
root config (`tsconfig.base.json`, `biome.json`, `pnpm-workspace.yaml`, `scripts/`,
`guardrails/`) serialize like any shared-file change. Worktree isolation per mutating agent
is unchanged.

## Security-critical packages

Packages carrying `"securityCritical": true` in their `package.json` (auth, token handling,
verifiers, SSRF surfaces) keep the suite's stricter discipline: exhaustive tests, adversarial
review, never auto-merged — the drive/verify-merge security exclusion maps to their
`packages/<name>/**` path globs.

Every package manifest states the flag, as `true` or `false`: `true` for packages that handle
sign-in, tokens, trust, guarding or bridging, `false` otherwise. `pnpm run check:security-critical`
(also part of `lint:root`) runs `scripts/check-security-critical.mjs`, which fails when the flag is
missing or not a boolean, when it is `false` although a word of the package's name (`auth`, `dpop`,
`token`, `trust`, `guard`, `bridge` and similar) says otherwise, or when a package-level `suite.json`
disagrees. The flag sets the review rules; it does not claim test coverage. Fixture tests are in
`test/check-security-critical.test.mjs`.

## Supply chain

- `.npmrc`: `ignore-scripts=true` — no dependency lifecycle script ever runs (pnpm 10 also
  requires explicit build allowlisting; we allowlist nothing).
- Before adding ANY dependency: `pnpm run check:packages <name>`
  (`guardrails/scripts/check-packages.mjs`, policy in `guardrails/package-policy.json` —
  ported from prod-solid-server).
- Follow-up (tracked, not yet wired): the gitleaks/pre-commit stack — not trivially portable
  from PSS (python/ruff hooks don't apply here).

## Domain models are generated, not hand-written

A domain model package (typed read/write accessors over a vocabulary, plus its SHACL
shape) is **generated**: `@jeswr/federation-codegen` compiles the ontology, the SHACL
profile and a `codegen.config.json` into `src/generated/`, and `@jeswr/model-runtime`
interprets it. The package keeps only a thin facade, its vocabulary constants and any
domain policy SHACL cannot express (bead sst-ild.7.6; design of record
`decisions/0003-domain-model-codegen.md`).

- Start from the federation sector's SHACL where one exists
  (`packages/solid-federation-vocab/sectors/<sector>/<sector>.shacl.ttl`). A package's
  codegen profile may narrow it, and states each narrowing and omission in the profile
  header or the package README (see `packages/solid-listening/README.md`).
- When closed admission rejects a construct the model needs, file a bead against the
  generator (or extend it under review) instead of hand-writing accessors around it.
- Packages with a `codegen/concord.json` (such as `packages/solid-journal`) take their ontology and shapes from releases made in
  [Concord](https://github.com/standards-concord/standards-concord), pinned by version and
  hash through `@jeswr/concord-models` (`tools/concord-models/README.md`). Change such a
  model in Concord and pull the release; never edit `codegen/concord/`,
  `codegen/ontology.ttl` or `codegen/shapes.ttl`.
- Every generated project carries a `codegen` script and a byte-for-byte drift test;
  `pnpm run check:codegen` (part of `lint:root`) enforces both. Never edit
  `src/generated/` by hand.
- Migrating an existing hand-written model uses the oracle method: its original tests
  pass verbatim through the facade, and every behaviour change is pinned in a test and
  listed in the README. `packages/solid-bookmark` is the reference.
- Normative vocabulary questions (which profile is canonical, whether to widen a
  datatype) are decisions for the maintainer: file them as tracker beads labelled
  `needs:jesse`, and keep the generated model on the current profile meanwhile.

## Conventions inherited verbatim from the suite

Namespace (`@jeswr/…`, never `@solid/…`); RDF discipline (`@jeswr/fetch-rdf` parse,
`@solid/object`/`@rdfjs/wrapper` accessors, `n3.Writer` serialise, never hand-built triples);
provenance (commit trailers naming the actual authoring model + `AUTHORED-BY` file markers);
git identity `63333554+jeswr@users.noreply.github.com`; public repo; `suite.json`
self-reporting (keep both `packages[]` and `applications[]` current as projects import); no
markdown TODOs — work goes in the tracker.
