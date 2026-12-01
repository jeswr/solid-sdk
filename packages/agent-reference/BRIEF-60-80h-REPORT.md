<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-80h) -->

# Brief 60-80h — sst-ans.43

## Confirmed gaps

Four tests failed on the original engine with signed synthetic deliveries. They exercised the same receipt-filtered `admittedFacts` entry point that host recall uses.

| Case | Original result |
| --- | --- |
| A confirmed winner receives a refused revision | Recall exposed the confirmed loser because it checked the refused successor revision under the winner's ID. |
| A refused winner receives a weaker admitted revision | Recall hid the original fact because the weaker revision shared the refused winner's ID. |
| An admitted successor beats a refused revision | The gate also marked the earlier confirmed revision under the losing ID. Recall omitted it altogether. |
| A conflicting delivery produces a refused tie | Recall omitted the earlier confirmed fact both live and after reopening the state and ledger. The test verified the inbound tie from the durable audit record. |

## Implementation

The gate marks the exact losing context revision using its statement ID, digest, delivery receipt, and admitted purpose. It persists the winning digest and delivery receipt alongside the existing successor ID. Receipt-filtered recall selects the latest confirmed revision per statement ID from task history. A supersession takes effect for recall when the winning delivery receipt is confirmed. A refused tie leaves prior confirmed facts recallable. The live gate continues to use its provisional precedence decisions when processing an inbound message. [Gate memory](src/gates/common.ts), [inbound precedence](src/gates/inbound.ts), [runtime recall](src/runtime/agent.ts)

The daemon's `facts()` supplies the committed-receipt predicate to the reference runtime. `createRuntimeMemory` applies its existing purpose, terms, and derived-input checks to the returned facts. The gate adapter also delegates to `admittedFacts`. Both hosts use the engine fix through their existing entry points. [Daemon gate](../../apps/agent-daemon/src/gate.ts), [daemon recall](../../apps/agent-daemon/src/memory.ts), [gate adapter](../agent-gate-adapter/src/adapter.ts)

Legacy holds recorded with only a successor ID stay withheld because the state cannot reliably identify which revision won. Historical recovery would require evidence linking the original precedence decision to the exact winning digest and committed verdict. The test covers the conservative legacy behavior. [Legacy hold test](test/admitted-facts.test.ts)

## Verification

- The signed regression tests verify all three cases live and after reopening the persisted runtime. They also check a refused identical delivery of a confirmed winner and confirm that a tie still keeps held facts out of the core's active view. [Regression tests](test/admitted-precedence.test.ts)
- The final engine batch passed all 87 tests across 11 files. It covered the changed tests, `engine.test.ts`, both oracle files, the conformance matrix and claim suites, existing precedence tests, and storage RDF and vocabulary checks.
- The prescribed engine build and package TypeScript check passed. The storage ontology and SHACL change was regenerated with the package's code generator, and a fresh generation matched the resulting artifacts byte for byte. The RDF pipeline and Biome at error level passed.
- The daemon's `daemon.test.ts` and `memory.test.ts` passed all 116 tests. The gate adapter's `adapter.test.ts` and `setup.test.ts` passed all 8 tests.
- `check-no-trace-change.mjs` passed and reported 295 runs, zero disagreements, and five blocked paths for both scenario runs. `generate-traces.mjs` rewrote five mortgage traces and the index. It stamped the current HEAD in `generated.commit`, omitted the checked-in `x-authored-by` field, and regenerated just its five index rows. All five rows and the trace events matched their committed content. I restored the six affected files with `git checkout --` using a temporary copy of the read-only worktree index. The trace directory and `scenario-runs.json` match the checkout.
- The supplemental `state-file-format.test.ts` exhausted the required 3 GiB heap during its shared-chain test with 40 entries. The same failure reproduced in an isolated run against the original implementation. The storage round-trip and vocabulary suites cover the changed persisted field independently of that failure.

## Review fixes (round 2)

The three review cases failed on `0e3e01b9` using signed fictional deliveries,
`FileStateStore`, and `FileLedger`. The same sequences passed with the three
affected engine modules from `origin/main` (`d82bca7d`). The legacy tests reopen
the ID-only snapshot layout emitted by that version by removing the round-one
revision link from the hold and its context entry. [Regression tests](test/admitted-precedence.test.ts)

| Sequence | Failure before the fix | Result after the fix |
| --- | --- | --- |
| Admit A, refuse stronger B, then admit an identical B in a fresh delivery | Recall returned A and B live and after reopen. | Recall returns B. With `includeSuperseded`, A carries the supersession marker. Repeated refusals and a confirmed retry for a different purpose leave A available. |
| Admit A1, then receive A2 and stronger B in one receipt-free delivery for an operation without required claims | The active view returned B live and A1 plus B after reopen. | Both active views return B live and after reopen. This also works when A2 repeats a previously seen digest. A later winning revision of A becomes active and survives another reopen. |
| Reopen an ID-only hold on A with one compatible, refused B | Receipt-filtered recall omitted A, and the daemon's supersession filter would withhold it. | Recall returns A without a supersession marker. A confirmed B preserves the hold, as does missing or ambiguous successor history. |

Recall checks retained deliveries for the exact winning digest in the same task
and purpose. Receipt-free decisions record the latest held revision's order so
restoration can suppress older siblings. An additional test exposed a persistence
error when a restored fact later lost precedence. Restoration now removes
context-only fields before a fact can be written as a hold. The daemon supplies
its committed-receipt predicate to this same runtime path, and the adapter also
delegates its fact lookup to the runtime. [Gate memory](src/gates/common.ts), [runtime recall](src/runtime/agent.ts), [daemon gate](../../apps/agent-daemon/src/gate.ts), [adapter](../agent-gate-adapter/src/adapter.ts)

Legacy recovery uses retained evidence and the host's boolean receipt predicate.
An ID-only hold stays in force if the successor revision cannot be established.
The historical order of a receipt-free revision that never received a context
entry cannot be reconstructed from the old hold alone.

### Round 2 verification

- The focused recall and precedence batch passed 15 tests across two files. The
  subsequent engine batch passed 76 tests across seven files, including
  `engine.test.ts`, both oracle files, the conformance matrix, the conformance
  claim suite, and the existing claim-failure and precedence suites.
- The prescribed non-Turbo build, package TypeScript check, and Biome error-level
  check passed. The round-two runs encountered neither loopback nor subprocess
  restrictions.
- `check-no-trace-change.mjs` passed with 295 runs, zero disagreements, and five
  blocked paths in both scenario runs. `generate-traces.mjs` regenerated five
  mortgage traces and their index rows. All events and rows matched the
  committed versions. The trace files differed in commit and authorship
  metadata, and the generator selected only those five rows for the index.
  I restored the six files with `git checkout --` using a temporary copy of the
  worktree index, then verified both `traces/` and `scenario-runs.json` against HEAD.

## Review fixes (round 3)

All three findings reproduced on `6c55bb274` with signed fictional deliveries and
file-backed state and ledger. The new tests use the signed erasure operation, a
`describe` request with no core hook, and a pinned mailbox with exact-send
approval. [Regression tests](test/admitted-precedence.test.ts)

| Sequence | Failure before the fix | Result after the fix |
| --- | --- | --- |
| Admit A, refuse stronger B, admit an identical retry of B, then erase B | A reappeared without a supersession marker, live and after reopen. | B's tombstone and confirmed receipt preserve the exact revision's win. Default recall is empty. `includeSuperseded` returns A with its marker. Erasing a retry confirmed for a different purpose leaves A available. |
| Refuse B1, admit stronger A, then admit stronger B2 via `describe` and reopen an ID-only snapshot | The only retained B context entry was B1. Its refusal wrongly released A. | The runtime keeps the hold on A when the snapshot lacks the exact winning revision. |
| Admit A and stronger B together without receipts, then approve an independent email containing A's distribution-banned phrase | The gate stopped the approved email live and after reopen because its context included A. | The email is sent in both cases. If A entered core context before losing, the same text and approval still stop at the distribution prohibition. |

Recall uses the confirmed winner's statement ID, digest, task and purpose to match
an erased retry. The digest also binds the original claim period. Erased rows
provide precedence evidence, while recallable facts still require a payload.
[Runtime recall](src/runtime/agent.ts)

The round-two test for a single retained refused legacy successor still checks
that recall returns A while the explicit winning revision link is available. Its
ID-only assertion now requires A to remain held. One retained entry cannot show
that no other revision won, even when the retained entries have admission order.
Recovering a specific winner from an ID-only snapshot requires further durable
evidence linking the decision to that revision.

Gate memory persists a revision held before core exposure as a precedence hold
with its admission order. Restoration and receipt-filtered recall read this
history. Outbound context checks use core context, including revisions that were
exposed before being held. Older snapshots without a record of this distinction
retain their context checks. Snapshots with the new hold kind require a runtime
that recognizes it. [Gate memory](src/gates/common.ts),
[store model](src/model/store/memory.ts)

### Round 3 verification

- The final Vitest batch passed all 233 tests across 16 files. It covered the
  changed precedence tests, `engine.test.ts`, both oracle files, the conformance
  and configuration matrices, the conformance claim suite, and the related
  email, erasure, state RDF, vocabulary and codegen tests.
- The prescribed engine build, package typecheck, Biome error-level check and
  RDF pipeline passed.
- `check-no-trace-change.mjs` reported 295 runs, zero disagreements and five
  blocked paths for each scenario run. `generate-traces.mjs` rewrote five
  mortgage traces and selected their five rows for the index. All event content
  and generated index rows matched HEAD. The trace files changed only the
  generating commit and authorship metadata. I restored those six files with
  `git checkout --` using a temporary copy of the worktree index and verified
  `traces/` and `scenario-runs.json` against HEAD.

## Review fixes (round 4)

On `50d728895`, three regression cases reproduced the email bypass with signed
fictional statements and a pinned mailbox. `describeFor` read the losing
statement's original value. The email gate recorded `go` and invoked the test
adapter after exact approval, both live and after reopening file-backed state.
The round-three snapshot reproduced the same result. The control with no
registered hook sent the independently composed email as expected.
[Regression tests](test/admitted-precedence.test.ts)

The runtime records exact revisions exposed to `describeFor` as outbound context
with their original terms and inactive precedence status. The approved email now
stops with `prohibited`. The active fact view still contains only the winner, and
an independent email can still be sent when the restriction stayed in gate-only
history. Reopening a round-three snapshot recovers the exposure from the retained
signed request and its matching context entry. This recovery requires a verifiable
retained request. The restart tests verify that the exact pending approval
survives reopening and still reaches the email gate.
[Runtime](src/runtime/agent.ts)

### Round 4 verification

- The final Vitest run passed 197 tests across 18 files, including
  `admitted-precedence.test.ts`, `engine.test.ts`, both oracle files, all four
  matrix test files, and the related email, claim, precedence, state, and codegen
  suites. All edits are in `agent-reference`.
- The prescribed engine build, package typecheck, Biome error-level check, and
  RDF pipeline passed.
- `check-no-trace-change.mjs` reported 295 runs, zero disagreements, and five
  blocked paths for each scenario run. `generate-traces.mjs` selected five
  mortgage traces for the index. The trace events and all five generated index
  rows matched HEAD. The trace files differed in generating commit and
  authorship metadata. I restored the five trace files and the index with
  `git checkout --` using a temporary copy of the worktree index. The trace
  directory and `scenario-runs.json` match HEAD.

## Review fixes (round 5)

The signed receipt-free regression admitted A1, held A2 behind a stronger
statement, and reopened the runtime before sending a `describe` carrying A2 to
`describeFor`. The checkpoint assertion failed because the saved A2 row had
changed from a precedence hold to an unaccepted statement. The active view
still returned only the winner in this sequence. Restoration also recognizes
unaccepted statement rows that retain their admission order and precedence
decision. [Regression test](test/admitted-precedence.test.ts)

Describe evidence tracking now records exposure on the exact held revision.
The checkpoint retains its hold kind, admission order and precedence decision.
Outbound context still carries the held revision's terms, and both active fact
views return only the winner after reopening. The earlier email regressions
cover live exposure, durable exposure and recovery from a round-three snapshot.
Recovering exposure on a hold without the marker still requires the retained
signed request and its matching context entry. [Runtime](src/runtime/agent.ts),
[gate memory](src/gates/common.ts)

### Round 5 verification

- The engine batch passed all 197 tests across 17 files. It covered the changed
  precedence suite, `engine.test.ts`, all four matrix files and the related
  claim, email, persistence, vocabulary and codegen suites. The two oracle files
  passed all three tests against the checked-in traces.
- The prescribed engine build, package typecheck, Biome error-level check and
  RDF pipeline passed.
- `check-no-trace-change.mjs` reported 295 runs, zero disagreements and five
  blocked paths in each scenario run. `generate-traces.mjs` regenerated five
  mortgage traces. Their events and five index rows matched HEAD. The trace
  files differed in commit and authorship metadata, and the generated index
  contained only those five rows. I restored the six files with `git checkout --`
  using a temporary copy of the worktree index. The trace directory and
  `scenario-runs.json` match HEAD.

## Review fixes (round 6)

On `7f85bb820`, reopening a receipt-free hold with the optional `accepted`
field omitted let an approved test email reach the adapter after `describeFor`
read the held revision. The explicit-`false` control stopped the email.
Outbound context now includes exposed holds for both checkpoint forms and
enforces the stored distribution prohibition. The checkpoint keeps the hold
and its precedence decision. After reopening, the winner remains the sole
active fact. [Regression tests](test/admitted-precedence.test.ts),
[gate memory](src/gates/common.ts)

The legacy test verifies that an ID-only hold with a single retained refused
successor keeps the earlier fact out of default recall after reopening.
`includeSuperseded` still returns the fact with its hold marker. The legacy row
records a successor ID. A retained refusal with that ID leaves open which
revision won, so releasing the hold would require signed, durable evidence on
the hold identifying the winning revision and its refusal.
[Regression tests](test/admitted-precedence.test.ts),
[runtime recall](src/runtime/agent.ts)

### Round 6 verification

- The focused precedence and admitted-facts suites passed all 27 tests. The
  omitted-field case failed on the original engine with `go` and a test adapter
  call. After the fix it records `stop` with `prohibited` and leaves the adapter
  untouched.
- Package typechecking, Biome at error level, and the RDF pipeline check passed.
- Both oracle suites passed all three tests.
- The configuration matrix passed all 43 tests.
- The final engine and conformance batch passed all 107 tests across 11 files,
  including `engine.test.ts`, the other three matrices and the related claim,
  precedence, terms, email, state, vocabulary and codegen suites. In total,
  180 tests passed across 16 files.
- All five build steps passed, including the exported schema check. The full
  scenario runner reported 290 runs, zero disagreements and ten blocked paths.
  The five additional blocked paths require the locally unavailable
  `sparq-zk-result/5` package. Eight recorded joint paths retained their original
  SHA-256-verified trace bytes.
- `check-no-trace-change.mjs` matched the published traces, outlines and
  manifest rows for its two scenarios. The five reference traces matched
  apart from generation metadata, and the reference index selected their five
  existing rows. The full runner also regenerated linked views, packet and
  settlement data, and their digests. Every regenerated trace kept its event
  and decision sequence, and all outlines matched byte for byte. The five
  manifest row differences corresponded to the missing local proof adapter.
  The runner starts from fresh stores, where holds record `accepted: false`.
  I restored the tracked traces, outlines and manifest from HEAD and removed
  the two untracked generated linked tables.
