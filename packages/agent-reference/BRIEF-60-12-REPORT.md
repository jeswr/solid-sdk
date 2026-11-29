<!-- AUTHORED-BY Codex GPT-6.2 Sol -->

# Brief 60-12 · Ledger row hardening

## Changes

- `src/store/ledger.ts` checks JSONL member names before inspecting parsed values. It refuses duplicate names at any depth, unsealed top-level fields, non-finite numbers, and negative zero. Negative zero is also refused in decoded N-Quads payloads and when verifying decoded rows. `LedgerRowError` gives a zero-based row index and a fixed rule, with parser messages and row data omitted. The seal preimage and chain format are unchanged.
- `src/domains/purpose-store-core.ts` verifies persisted evidence before using revision IDs to decide what to repair. `src/domains/purpose-store.ts` documents the startup check.
- `test/ledger-strict-rows.test.ts` exercises hand-altered rows, failed recovery without file edits, legitimate evidence repair, writer normalization of negative zero, and a 10,000-row clean ledger. `test/ledger-file-format.test.ts` pins the committed legacy fixture's head and verifies append and reopen across rotation.

## Failing-first checks

The initial focused run had 9 failures and 35 passes. The four bead regressions failed on the extra JSONL field (sst-ans.39), negative zero (sst-ans.40), a duplicate hiding `1e400` (sst-ans.41), and the altered purpose-store revision (sst-ans.38). The escaped nested duplicate, identical sealed-field duplicate, duplicate-versus-overflow priority, unsafe JSON syntax error, and decoded unsealed field also failed. A follow-up test reproduced acceptance of negative zero in N-Quads before the same read check was applied there. All passed in the final focused run.

## Verification

| Command | Result |
| --- | --- |
| `pnpm exec vitest run test/ledger-file-format.test.ts test/ledger-strict-rows.test.ts` | 47 passed. |
| `pnpm exec vitest run test/loadable-stores.test.ts test/record-rdf.test.ts test/record-corpus.test.ts test/forum-range.test.ts test/email.test.ts` | 79 passed across four files. A Vitest worker exited before the corpus test finished. The same command without `test/record-corpus.test.ts` passed all 79 tests. |
| `pnpm exec vitest run test/ledger-strict-rows.test.ts -t 'clean 10,000-row' --silent=false --reporter=verbose` | Passed. Separate Vitest processes measured medians of 142.2 ms on the baseline and 148.4–167.4 ms with hardening. |
| `node --input-type=module` alternating the compiled baseline and hardened readers on the same 10,000-row file | Median read and verification was 130.9 ms on the baseline and 131.2 ms with hardening, over 11 measured runs each after warmup. |
| `npx --offline tsc -p tsconfig.build.json && node scripts/copy-generated.mjs` | Passed. |
| `pnpm run typecheck` and `pnpm run lint` | Passed. The RDF pipeline reported zero failures and 216 explicit remaining violations. |
| `pnpm run check:agent-layers` | Passed. |
| `pnpm run test` | Stopped after about 18 minutes with three reported failures and no full-suite summary. The ingress and catalogue failures reproduced on the baseline. The linked trace case passed on rerun. |
| `pnpm exec vitest run --config eval/e0/vitest.config.ts` | 17 passed. |
| `pnpm exec vitest run --config vitest.browser-platform.config.ts` | 11 passed. |
| `pnpm exec vitest run test/trace-linked.test.ts -t 'mortgage-core \(authenticity-data-integrity\)'` | The case that failed in the broad run passed on its own, both here and on the baseline. |
| `node scripts/check-no-trace-change.mjs` | Passed for both scenarios. The worktree traces, outlines, and scenario manifest are clean. |

## Follow-up

- Proposed bead to resolve the existing profile-refused opener assertion in `test/runtime-graph-ingress.test.ts:176`. On both this change and the untouched baseline, `ledgerAuditHead` advances from sequence 0 to 4 during the refusal.
- Proposed bead to reconcile the offline catalogue run and the committed manifest. The baseline test in `test/engine.test.ts:101` counts 163 paths where the manifest expects 168.
- Proposed bead to persist an independent purpose-store head. Startup verifies the retained chain. An independent checkpoint would also make full-chain rewrites and tail truncation detectable.

The full workspace gate was omitted because it would run the trace-generating package build.

## Review (Claude, round 1)

PASS (`reviews/60-12-claude-review-1.md`). The duplicate-key scanner agreed with a reference
parser on 200,000 random documents and is linear. Lows filed as sst-ans.75: re-sealed
purpose-store edits need an independent head; `-0` makes `verifyLedgerRange` throw rather than
return a failure; `verifyLedgerRange` does not refuse unsealed fields; other spellings of one
number still verify; N-Quads comment lines; missing edge-case tests.
