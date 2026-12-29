<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-34) -->
# Brief 60-34 — configuration step-down follow-ups

Reviewed all six findings against the branch base, `b4a8296fd` (`origin/main`).

| Bead | Review locations on the branch base | Change and regression coverage |
| --- | --- | --- |
| sst-ans.138 (F1) | `agent.ts:6470–6520`, `no-step-down.test.ts:521–563` | A matching approval against an unknown floor allows the verified party's first offer to establish a concrete floor. An older active placeholder is omitted from new eviction records and saved evictions. An unbound representative leaves an unknown floor intact. The legacy return and new-eviction checks failed on the branch base. |
| sst-ans.139 (F2, F5) | `agent.ts:699–715`, `:6439–6445`, `:6476–6486`, `:6547–6583` | Explicit caps must be positive safe integers strictly below replay capacity. The default disables evictions when capacity is at most one. Tests cover caps equal to and above capacity, invalid caps and alert thresholds, the three parts of the default formula, capacity refusal after verifying an unbound signer's representation, refusal before replay or message retention for a bound signer, and upgrade seeding at the rolling-window boundary. Caps equal to capacity or as large as `Number.MAX_SAFE_INTEGER` passed construction on the branch base and failed the new assertions. |
| sst-ans.140 (F3, F4) | `agent.ts:1320–1358`, `:6397–6445`, `no-step-down.test.ts:565–621` | Recovery imports identifiable parties as unknown when ledger verification fails, preserving active floors and the eviction budget. It emits the warning before saving. The memory-ledger test failed on the branch base because it saved an empty list. The file-ledger test forces mandate loading to abort and captures whether the warning had been emitted at the first save. The saved ledger checkpoint is checked across both starts. |
| sst-ans.141 (F6) | `agent.ts:6547–6583`, `:10388–10428`, `no-step-down.test.ts:623–686` | For a verified party whose memory slot requires an eviction, the inbound guard refuses while the cap binds, before an approval request or consumption. An outstanding approval and its hold survive this refusal, and the same approval can be submitted after the cap frees a slot. On the branch base the capped weak offer prompted and the blocked replay consumed its approval. |

The branch base also failed the new unbound-representative test by removing its party's unknown
eviction, the capacity-one test by allowing an eviction, and the file-ledger abort test by saving
before the warning. The positive default-cap cases and the existing invalid-value rules passed
on the branch base.

Temporary changes to individual guards confirmed the F5 coverage before restoring the source.

| Probe | Failing assertion |
| --- | --- |
| M6, remove the cap check in `rememberConfiguration` | The message from the unbound signer was admitted after representation verification. |
| M7, remove the inbound cap refusal | A capacity-refused message left a replay entry. |
| M11, remove eviction-time seeding | The upgraded snapshot lacked the recent eviction timestamp. |
| F4, move the warning after mandate loading | The first save observed zero warnings before the simulated startup abort. |

## BL-9 edits

### Unknown floors and ledger migration

Previous wording

> If a legacy eviction lacks the configuration, every offer
> in a new conversation requires approval. When a party returns to the active memory, the
> agent carries its floor forward and removes the eviction from the list. It records when an
> eviction supplied the floor for an approval request. On upgrade, the reference engine
> seeds a missing list from verified retained eviction records. If verification fails, it
> issues a warning and saves an empty list.

Updated wording

> An eviction without a configuration supplies an unknown floor.
> An offer from a key bound to that party requires approval in a new conversation while the floor
> is unknown. The first approved offer eligible to update the memory establishes the party's floor.
> When a party returns to the active memory, the agent carries its known floor forward and removes
> the eviction from the list. The agent leaves the configuration field absent when recording an
> eviction of an unknown floor.
> It records when an eviction supplied the floor for an approval request. On upgrade, the reference
> engine seeds a missing list from retained eviction records. If ledger verification fails, it
> warns before saving the migration and restores identifiable evicted parties with unknown floors.
> These records can require approval and leave active floors and the eviction budget intact.

### Cap and approval ordering

Previous wording

> When the cap prevents an eviction, the agent holds
> a new party's offer for approval if the host accepts a configuration declared stronger
> than the offer. An offer that still requires an eviction to proceed is refused with
> `capacity` while the cap prevents it.

Updated wording

> The configured cap MUST be a positive integer below
> the replay-set capacity. The reference engine defaults to one quarter of that capacity,
> rounded down and bounded between 1 and 32, with evictions disabled when the capacity is at
> most 1. If the cap prevents an eviction known to be required, the agent refuses with
> `capacity` before requesting configuration approval. If a held offer hits this capacity
> check on replay, the hold and unused approval remain available for retry while valid.

## Verification

- All 65 tests in `test/no-step-down.test.ts` passed on the final rerun.
- The nine companion suites passed 161 tests across the configuration matrix, RDF records and
  state, labels, JSON-LD fixtures, settlement source admission, sender rate, prose replies, and
  SPARQ query handling. The optional real Noir query proofs were unavailable in this environment
  (13 tests behind existing archive checks).
- All five selected `test/engine.test.ts` data-contract tests and all 17
  `packages/personal-agent/src/pilot/review-fixes.test.ts` tests passed.
- Vitest ran one process at a time with `--maxWorkers=1` and
  `NODE_OPTIONS=--max-old-space-size=2048`.
- The manual `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs` compile, the
  package type check, and error-level Biome passed.
- `node scripts/check-no-trace-change.mjs` passed for both scenarios. The trace, outline, index,
  and manifest paths have an empty Git diff.

## Review fix (60-34b)

<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-34b) -->

| Finding | Change and regression coverage |
| --- | --- |
| High, payment validity | `git diff origin/main...HEAD` is empty for `src/gates/payment.ts` and `src/wire/payment.ts`. The finding came from the stale review range. |
| Medium, receipt release | The effect-conclusion method is identical to the PR base. It already saves the conclusion before releasing the receipt. The finding came from the stale review range. |
| Medium, failed ledger seed | Recover floors from the chain through the last row before the verification failure, provided that prefix verifies on its own. Unverified rows can add unknown floors only in spare slots, with those slots discarded first on later eviction. An unverifiable prefix or a head mismatch without a failing row seeds no floors. Only verified rows can seed a missing eviction budget. The capacity-two file-ledger test previously saved both fabricated parties, dropped the genuine floor, and lost its budget timestamp. The memory-ledger test still verifies that an unknown floor alone spends no budget. |
| Medium, unbound representative approval | Before asking for or consuming approval, check the slot that would be needed if representation for the claimed party succeeds. The authority check still controls the memory update. The unbound entry-email test previously returned `pending-approval` at the cap. The replay test previously recorded the approval as used after refusing its message with `capacity`. |
| Low, fractional capacity | Validate `maxSeenMessages` with the existing positive-safe-integer limit checks. No workspace caller sets a fractional value. The runtime construction test with capacity `1.5` and cap `1` previously succeeded. |
| Low, durable consumption | The replay test checks the persisted snapshot at the `message-in` append for the exact spent approval ID, the removed hold, and the absence of a replay entry. Concurrent submissions of the same signed answer admit once. Removing either the `usedApprovals` assignment or the callback's `persist()` made both signer cases fail at the saved approval ID assertion. |

### BL-9 wording

> The per-party memory survives restarts
> and uses the configured replay-set capacity as its size limit. The reference engine
> requires this capacity to be a positive safe integer. Time alone never expires
> an entry.

> On upgrade, the reference
> engine seeds a missing list from retained eviction records. If ledger verification fails, it
> warns before saving the migration and restores floors and seeds any missing eviction budget
> from the prefix it can verify before the first failing row. If it can verify that prefix,
> remaining rows may supply unknown floors for identifiable parties only in spare slots.
> These floors leave active floors, verified evictions and the eviction budget intact. The
> agent discards them first when later evictions need room.

> If the cap prevents an eviction known to be required, the agent refuses with
> `capacity` before requesting configuration approval. For an unbound signer whose
> representation would update configuration memory, the agent checks the capacity that
> would apply to the represented party before requesting approval. If a held offer hits
> this capacity check on replay, the hold and unused approval remain available for retry
> while valid.

### Verification

- Manual TypeScript compile and generated-file copy, package typecheck, and error-level
  Biome passed.
- Both trace comparisons passed. The committed traces, outlines, and manifest have an
  empty Git diff.
- All 150 tests passed across no-step-down, configuration extends, configuration matrix,
  labels, JSON-LD fixtures, and the conformance matrix. The 68 no-step-down tests
  passed again after restoring the source from the two approval probes.
- All five selected engine data-contract tests and all 18 Personal Agent review-fix tests
  passed. The Personal Agent run used the installed workspace Vitest binary and a
  temporary local link to the compiled Agent Reference package.

## Lead fix after the re-review

The GPT re-review (`reviews/734-stepdown-followups-rereview.md`) found that re-verifying the rows
before the first failure only checks their internal consistency: under a trusted head, a
replacement ledger with a self-consistent forged prefix followed by a failing row would restore
forged floors as verified and charge them to the eviction budget. The split now applies only to a
record with no trusted head of its own and no required checkpoint, where a self-consistent prefix
is all such a record ever offered. Under a trusted head no row counts as verified, so every row
can supply only an unknown floor in a spare slot and none seeds the budget. The file-ledger test
now pins that (the intact first row gives an unknown floor and no budget), and a new test pins the
headless split. BL-9 now reads:

> warns before saving the migration. A record with no trusted head of its own restores floors
> and seeds any missing eviction budget from the self-consistent rows before the first failing
> row. Under a trusted head no row counts as verified, because the head authenticates only the
> whole chain. The remaining rows may supply unknown floors for identifiable parties only in
> spare slots.

The re-review's low finding (the capacity precheck shows whether a claimed party has a memory
slot before representation is verified) is filed as a follow-up bead.
