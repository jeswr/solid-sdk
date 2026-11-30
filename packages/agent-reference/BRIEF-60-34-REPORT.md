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
