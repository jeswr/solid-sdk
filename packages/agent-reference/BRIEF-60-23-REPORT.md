<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-23) -->

# Brief 60-23 · Held-payment gate review follow-ups

| Change | Verification |
| --- | --- |
| P6 uses the same stored owner-approval check as `personApproved` before matching the terms and order digests. | With the separate person check passing, P6 asks again for used, expired and refused owner bindings. A current, unused owner binding passes. All three stale cases returned `go` before the fix. |
| The payment ask and CORE-OUT-6/7 describe a single-use exception for the exact payment in any action window until approval expiry. The signed scope still names the task, step and action limits, and window duration. | The autonomous-payment gate test failed on the missing window disclosure before the change. The runtime releases the combined approval after the rolling window advances while the step budget is still exceeded, and refuses reuse. |
| Runtime startup validates `gates.taskId` with the same IRI schema as the signed budget task. | Relative, malformed and empty task IDs all started before the fix. Each now fails before anything is written to the ledger. |
| A held payment request names the outstanding role or stronger approval form. The checks still run in their existing rounds. | Both first-ask disclosure assertions failed before the change. The role and stronger-approval tests still require the second decision before authorizing the order. |

The budget uses a sliding window. Adding a window start would change the strict signed schema and require a definition for the lifetime of a rolling window. The ask and spec use the existing signed scope.

The gate and runtime tests vary each signed limit independently. The runtime reopens with the changed live limit after signing, parks the same action with the new scope and leaves the payment unexecuted. The runtime also covers an intervening action filling the action budget and an over-budget hold restored from a snapshot without a scope. In both cases the payment-only signature is valid for the older request, and the gate holds the payment for a new combined approval. The budget-fill test then verifies that a payment-only answer to the new request is rejected and the combined approval executes the held payment.

The gate also holds a payment for a matching budget scope paired with either an unmatched order binding or a refusal. It blocks `paymentOrder` for an otherwise autonomous payment over budget until the combined approval is granted, and stops an over-budget retry even with a valid combined approval. The scope, budget-fill, snapshot and retry behaviors passed on the earlier code. The baseline comparison ran 56 tests with nine failures, all listed in the table.

## Recordings

Read-only linked replay matched the committed P6 verdicts and held-payment asks on all 64 payment paths across 41 scenario/configuration pairs. The recorded payments did not need the new budget or second-round approval notices. The trace, outline, scenario manifest and Explorer files match the checkout.

## Verification

| Check | Result |
| --- | --- |
| Outbound held payments, runtime payment mandate reload, approval release, task budget and implementation statements | 80 passed |
| Settlement payment checks and journeys, and stronger approval challenges | 61 passed |
| Labels and JSON-LD fixtures | 15 passed |
| Engine data contracts | 5 passed with the requested filter |
| Record corpus | Passed in 10m 57s with a 2 GiB Node heap |
| Errand | 248 passed across 14 files in 13m 28s with a 3 GiB Node heap. All coverage thresholds passed. |
| Reference compile and generated-file copy | Passed with `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs` |
| Reference typecheck, Biome at error level and `git diff --check` | Passed |

Every Vitest invocation used `--maxWorkers=1`.

Errand used the compiled reference package from this worktree. The app's missing local dependency links were supplied from the same-commit checkout. Six tests in the initial run failed to load Ajv from `solid-mcp`. Linking the locked Ajv from the local package store let both affected suites pass all 24 tests, followed by the clean full run with coverage. The temporary dependency links were removed after verification.

## CI follow-up (lead)

The startup rejection of a non-IRI `gates.taskId` broke the agent daemon, which uses plain
`task-<hex>` ids for gate memory. The runtime no longer rejects them at startup; instead a budget
exception names `derivedUrn("task", taskId)` when the configured id is not an IRI, so the
exception stays signable and the daemon keeps its ids. `test/task-budget.test.ts` now pins that
such ids start.
