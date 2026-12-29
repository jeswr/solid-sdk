<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-40) -->
# Brief 60-40 — forum fault and witnessed ranges

- **sst-ans.160** leaves fault unsettled when only the claimant's receipt attests a missing
  response endpoint. The signed decision identifies the endpoint's sequence, hash and witness.
  A pinned independent witness can support a finding for a missing response. The forum applies
  this rule to a missing endpoint in an answer, a late answer and the deadline audit.
- **sst-ans.161** adds `recordStatements` to signed decisions based on verified ranges. Each
  range reports the statement digest at its anchor, first entry, terminal and entries used in
  the ruling. A `null` digest records the absence of a digest at that point so readers can
  apply AC-13 even if a later entry activates a statement.
- **sst-ans.162** leaves fault unsettled if the anchor fails the ordering check or distinct
  verified receipts cover the same sequence of one subject's record. The forum and runtime
  share the check that a witness acts for a different party from the subject. Entry proofs
  now require a key pinned for both the segment actor and party.

Updated the accountability spec and conformance mapping. Typed segment failure points removed
the two JSON signature allowances for `LocalForum.segment`.

## Barrier mutations

Each probe ran once and the original source was restored immediately afterwards.

| Temporary change | Expected assertion failure observed |
| --- | --- |
| Remove the claimant-only endpoint guard | A different terminal, late answer and audit each found respondent fault. |
| Replace reported statement digests with `null` | The signed terms decision lost the digests at its verified record points. |
| Skip the anchor ordering check | The reversed receipts lost the ordering refusal. |
| Skip the receipt uniqueness check | Receipts at the same sequence lost the conflict refusal, both with equal and unequal chain digests. |
| Allow the subject's own party to witness a point | The self-respondent claim passed anchor verification using another actor from the same party. |
| Skip the party binding for entry proofs | A proof from the right actor under a different party's pin passed verification. |

## Verification

| Check | Result |
| --- | --- |
| `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs` | Passed |
| `pnpm run -s typecheck` | Passed |
| `pnpm run -s lint` | Passed with existing Biome warnings and zero RDF pipeline failures |
| `node scripts/check-agent-layers.mjs` from the repository root | Passed |
| `node scripts/check-no-trace-change.mjs` | Both scenario comparisons passed |
| `NODE_OPTIONS=--max-old-space-size=3072 node scripts/generate-traces.mjs` | Exited 0 and generated five traces. Restored `traces` and `scenario-runs.json` and verified both paths are clean. |
| Vitest with `--maxWorkers=1` and a 2 GB heap | 100 tests passed across `forum-range` (40), `forum` (16), `conformance-matrix` (16), `mortgage-suite-scenarios` (9) and `implementation-statement` (19), one file at a time. |

All requested checks are complete. The worktree changes are uncommitted.

## Conflict order (60-40b)

<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-40b) -->

The forum checks verified receipts for sequence conflicts and checks the anchor against both
the supplied and requested endpoints before applying the witness filter. AC-11 refusals
leave fault unsettled. Two regressions cover a third witness's anchor at the requested
sequence and after it, with the requested endpoint signed by a separate independent witness.
Moving the witness filter back ahead of the AC-11 checks made both tests fail because the
forum assigned fault to the respondent. Both passed after restoring the fix.

- Compile (`npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`), typecheck,
  lint and the agent-layer guard passed. Lint reported existing Biome diagnostics and zero
  RDF pipeline failures.
- `node scripts/check-no-trace-change.mjs` passed for both scenarios.
- `NODE_OPTIONS=--max-old-space-size=3072 node scripts/generate-traces.mjs` exited 0 and
  wrote five traces. The worktree index was read-only, so `git checkout -- traces
  scenario-runs.json` used a temporary copy of the index. After `git clean -fdq traces`,
  both paths were clean.
- Vitest passed all 102 tests across `forum` (18), `forum-range` (40), `conformance-matrix`
  (16), `mortgage-suite-scenarios` (9) and `implementation-statement` (19). Each file ran
  separately with `--maxWorkers=1` and a 2 GB heap.
