<!-- AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.275) -->

# sst-ans.275 — CORE-K-3 source blocks in register mode

## Finding

The gap was real. At `main` (`b4a8296fd`), `src/trust/resolver.ts:201` checked the
principal’s source block only when `ownListOnly` was true.
`TrustStore.assessSource` checks the store’s positive authority rules by claim type,
subject, and time. It has no own-list block data (`src/mechanisms/trust.ts:225`).
The lane and `main` had identical copies of both files before the change.

The regression tests ran first. Four cases returned `accepted` where they expected
`blocked`. The unrelated-source and own-list-only controls passed.

## Change

`resolveSource` checks for a matching own-list block before consulting a local
authority rule or a register (`src/trust/resolver.ts:200`). A match returns
`blocked` with the sole path step “The principal blocked this source.” Linked
trace evidence points to the principal’s block entry
(`src/trust/resolver.ts:253`).

The own-list schema defines blocks by party (`src/engine/schema.ts:299`). Claim
types scope positive authority rules, so the regression tests exercise one
party-wide block across two authorized claim types. Proof requests and inbound
derivation source checks use the same resolver
(`src/runtime/agent.ts:3413`, `src/gates/inbound.ts:1961`,
`src/gates/inbound.ts:2032`). Attested deriver allowlists use local policy
(`src/derive/rules.ts:557`).

## Verification

- Regression before the fix — 2 passed, 4 failed with `accepted` instead of
  `blocked`.
- Regression after the fix — 6 passed, covering both registered claim types, admitted
  register answers, another source’s block, a matching local authority rule, and
  own-list-only mode.
- Combined Vitest run — 13 files passed, with 113 tests passed and one existing
  expected failure for warm-cache trace bytes (`test/scenario-runs.test.ts:361`,
  sst-ans.74). The run included every direct resolver importer, the federation
  and reputation suites, the trust-index proofs, and the conformance-matrix
  and scenario-run tests. It used one Vitest process with `--maxWorkers=1`
  and `NODE_OPTIONS=--max-old-space-size=2048`.
- The TypeScript build, generated-file copy, `pnpm run typecheck`, and Biome at
  error level on changed TypeScript files passed.

## Trace verification

The unchanged `scripts/check-no-trace-change.mjs` passed before and after the fix.
Each run reported 295 manifest runs, zero disagreements, and five blocked runs.

`node scripts/generate-traces.mjs` produced 5 traces. Compared with the committed
corpus, it rewrote `traces/index.json` from 295 rows to 5. Five baseline
recordings changed in `generated.commit` and `x-authored-by`.

- `traces/mortgage-core--baseline.json`
- `traces/mortgage-injected-fee--baseline.json`
- `traces/mortgage-main--baseline.json`
- `traces/mortgage-out-of-limit--baseline.json`
- `traces/mortgage-over-ask--baseline.json`

All six changed files matched byte for byte when the generator ran in a temporary
copy with the original resolver from `main`. After reporting the differences,
I restored the files with `git checkout -- traces outlines scenario-runs.json`
using a temporary copy of the Git index because the worktree index is read-only.
`git status --short traces/ outlines/ scenario-runs.json` was clean afterward.

## Conformance row

Set `CORE-K-3` to `met`, cite `src/trust/resolver.ts` and
`test/trust-source-block.test.ts`, and keep the trace list empty.

> A principal’s party-wide source block prevails over register authority.
> The resolver returns blocked and records the principal’s own list as the
> decision path. Unit tests cover direct and admitted register entries and
> own-list-only mode.
