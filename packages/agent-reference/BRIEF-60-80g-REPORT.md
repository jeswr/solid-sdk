<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-80g) -->
# Brief 60-80g report: an own-list block prevails in register mode (sst-ans.275, CORE-K-3)

## Gap (confirmed on this checkout)

CORE-K-3 says a principal's block prevails over any register. TF-2 says the own list holds
blocks, and TF-7 sets the order in which sources are consulted. On `main` (ae1cbddf) the
resolvers did not apply a block in every case:

- `TrustResolver.resolveSource` read a block only when `ownListOnly` was set. In register mode
  `TrustStore.assessSource` does not know about own-list blocks, so a blocked source was
  accepted through the trust store's own source rule or through a register that lists it. This
  covered local registers and registers read from admitted signed answers (`answeredRegisters`).
- `TrustResolver.resolveRecipient` checked a block in every mode, but only on the first own-list
  entry for the party (`find`). A block listed after an entry that accepts the party was
  ignored, and the party was accepted.
- `PresentedFederationResolver` (`src/suites/trust-federation.ts`) answered for the presented
  subject from the verified chain alone, for sources and recipients, and never read the own
  list. A blocked lender with a valid chain was accepted.
- `ReputationResolver` only tightens what the base resolver returns, so it inherited the source
  gap. No other resolver path exists: `international` is a `PathKind` value only, and no code
  produces it.

Evidence: `test/trust-own-list-block.test.ts` run against the unchanged source gave 9 failed
and 4 passed (13 tests). Register mode returned `accepted`, not `blocked`, for: the register
case, the trust-store rule case, the no-root case, the task-scoped block, the block listed
after an acceptance, the signed-answer register, the recipient with a later block entry, and
the federation chain. The reputation suite returned `not-accepted`. The own-list-only source
case already returned `blocked`. It failed only on the recorded own-list step, which now uses
the same wording as a recipient block.

## Change

- `src/trust/resolver.ts`: a new protected `blockedBy(party, question, at)` returns a `blocked`
  resolution if any own-list entry for the party blocks it. The block is not scoped by task or
  claim type, and its position in the list does not matter. The path is the one own-list step
  `"<party> is blocked."`, the answer is `Blocked.`, there is no `rule` or `expires`, and the
  trace basis is the blocking entry. `resolveSource` and `resolveRecipient` call it first, in
  every mode, before `assessSource`, the root, registers, signed answers or retained
  registrations. The old source block, which applied only when `ownListOnly` was set, is
  removed.
- `src/suites/trust-federation.ts`: both overrides call `blockedBy` before the chain answer.
- On the resolver path the gates already treat `blocked` as a failure (anything other than `accepted` fails), so
  gate code needed no change.
- `conformance/01-core.json` CORE-K-3: the new test file and `src/suites/trust-federation.ts`
  are added, and the note is updated. The status stays `partly` because no committed trace
  shows the block.

## Tests

`test/trust-own-list-block.test.ts` has 13 tests. Each case with a block has a control without
one, which shows that the register, source rule, signed answer or federation chain would
otherwise accept.

- Sources: blocked in own-list-only mode and in register mode, with a register that lists the
  source as authorized, with a trust-store rule that accepts it, with no root, for any claim
  type or subject, with a block scoped to another task, with a block listed after an
  acceptance, and with a register read from an admitted signed answer. Another party is not
  blocked.
- Recipients: blocked in both modes, outgoing and incoming. Also blocked for a registered role
  in both modes, including against a current retained registration, and when the block is
  listed after an accepting entry.
- Federation: blocked for the source and the recipient after a chain that verifies.
- Reputation: stays `blocked` for the source and the recipient.
- Recorded path: exactly one `own-list` step, with no root, register or federation step, and
  `traceBasis` returns the blocking entry.

Mutation check (each mutation was reverted afterwards, and `cmp` confirmed the files were
restored):

- Removing the source block check in `resolveSource`: 7 tests failed.
- Removing the federation block checks: 1 test failed (the federation test).
- Removing the recipient block check: 4 tests failed.
- Restoring the old "first entry only" lookup in `blockedBy`: 2 tests failed.

Runs (one vitest process, `--maxWorkers=1`, `NODE_OPTIONS=--max-old-space-size=2048`):

- New file: 13 tests passed.
- The new file with `test/trust-*.test.ts`, `test/register-freshness.test.ts`,
  `test/conformance-matrix.test.ts` and `test/labels.test.ts`: 12 files, 52 tests passed.
- `test/engine.test.ts -t "data contracts"`: 7 passed, 7 skipped by the `-t` filter.
- `test/anonymous.test.ts`, which uses an own-list block: 3 tests passed.
- `tsc --noEmit` passes.
- Biome: no errors. The new test has no warnings, and the changed source files have only
  warnings that were there before.

Traces: `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`, then
`node scripts/check-no-trace-change.mjs` passed. It printed "Both scenario runs preserve the
traces, outlines and manifest rows." No scenario declares an own-list block, so no trace
changed.

## Coordinator follow-up: the two remaining limits are closed

The coordinator asked for both limits listed in the first pass to be fixed in this branch.

1. **Outbound gate, no-task path.** In `src/gates/outbound.ts`, `recipient()` passed a
   recipient on its introduced key when no task was known, without reading the own list. A
   probe with a blocked recipient and no `operation` returned `go`, with a recipient `pass`
   ("reached through the key pinned when the two were introduced").
   - Change: a new public `TrustResolver.resolveBlock({ party, at })` returns the same
     `blocked` resolution as `blockedBy`. `recipient()` calls it first, before the
     registration and no-task shortcuts. A blocked party gets a recipient `fail` with reason
     `not-authorised` and the resolution's one-step own-list path. This is the same verdict
     the resolver path gives a block.
2. **Comparison oracle.** `scenarioAcceptsRecipient` in `src/engine/compare.ts` read only the
   first own-list entry, so a block listed after an accepting entry, or after an entry for
   another task when a register accepts the party, returned `true`.
   - Change: the oracle refuses the recipient if any own-list entry blocks it, the same rule
     the engine now uses. The function is exported (documented as a test seam), so the oracle
     test can call it.

Tests: four new tests in `test/trust-own-list-block.test.ts`, which now has 17 tests.

- Gate control: an unblocked recipient with no task gets `go`.
- Gate block: a blocked recipient with no task gets `stop` / `not-authorised`, and the
  recorded path is only the own-list step. This holds whether the block is the only entry or
  is listed after an accepting entry.
- Oracle control: the recipient is accepted through the own list or the register.
- Oracle block: the recipient is refused whatever entry comes first.

Fail-first and mutation results:

- Before the oracle fix, the oracle block test failed (`true`, expected `false`).
- With the gate check disabled (`block && false`), the gate block test failed.
- Restoring the oracle's old first-entry check, or removing it entirely, failed the oracle
  block test.
- All files were restored afterwards, and `cmp` confirmed it.

Runs:

- New file, trust tests, register-freshness, conformance-matrix, labels, oracle,
  oracle-snapshot and anonymous: 15 files, 62 tests passed.
- `engine.test.ts -t "data contracts"`: 7 passed.
- Compare-dependent files (after-refusal, branch-comparison, mortgage-suite-scenarios,
  transport-bindings): 4 files, 192 tests passed.
- Typecheck passes. Biome has no new findings.
- `check-no-trace-change.mjs` passed again ("Both scenario runs preserve the traces, outlines
  and manifest rows.").
- CORE-K-3 matrix row: `src/gates/outbound.ts` added to the cited code.

## Round 1 review fixes (PR #746)

Both reviews failed the branch at 8ffc6455. Several admission and release paths did not go
through the resolver, so a block did not yet prevail "in every mode". Each item below has a
fail-first test. Against the 8ffc6455 source, 12 of the 35 tests in the two test files failed.
Each item also has a mutation check.

1. **Inbound sender admission, through pins and registrations.**
   - The gap: a current gate pin admitted a sender before any block check. A blocked sender
     with a valid registration was reduced to `false` and then held behind an unknown-sender
     prompt. The engine also built gate pins and retained registrations entry by entry, so a
     block listed after an accepting entry left the pin in place.
   - The fix: `AgentRuntime.senderBlock` checks the claimed party, the actor and the party the
     verifying actor key is bound to, through `resolveBlock`. It runs for every signed message,
     in every configuration, before the pin, registration and unknown-sender paths. A blocked
     sender gets a `source` `fail` with reason `not-authorised` and the own-list resolution, a
     `refuse` decision, and `rejected`.
   - `run.ts` now builds pins and retained registrations from `unblockedEntries`, which drops
     every entry for a party that a live block covers.
   - Tests: a pin with `[block]` and with `[accepting, block]`; a register-accepted sender with
     a block (refused, no prompt); unblocked controls; and the `unblockedEntries` cases.
   - Mutations: turning off the sender check fails 2 tests. Going back to the per-entry filter
     fails 1.
2. **Inbound federation admission.**
   - The gap: `Admission.source` used `present().ok` directly.
   - The fix: when the sender is the federation subject, the block is checked first. A blocked
     subject gets a `source` `fail` with reason `not-authorised` and the own-list resolution. It
     becomes the source failure, and the chain is not evaluated.
   - Test: at `Admission.source`, with a verified chain and an unblocked control.
   - Mutation: 1 test fails.
3. **Actor-only addresses.**
   - The fix: `resolveBlock` also checks each party that a pinned actor key for the given actor
     IRI is bound to.
   - Tests: an actor-only address for a blocked party is stopped. An unblocked address, and a
     block on an unrelated party, are released.
   - Mutation: 1 test fails.
4. **Message-release boundary.**
   - The fix: `checkMessageRelease` checks the block of `to.party` and `to.actor` before the
     registration check and before the shortcut that skips the recipient check for a matching
     intent. It records `not-authorised` with the own-list path.
   - Tests: both branches. The matching-intent shortcut with a current pin is stopped. With no
     pin, the result is `not-authorised`, not `source-unknown`.
   - Mutation: 2 tests fail.
5. **Block expiry (TF-2).**
   - The fix: `ownListBlock` (used by `blockedBy`, `resolveBlock` and `unblockedEntries`) and the
     oracle both treat a block with `expiresAt` as lapsed at that instant (exclusive) and after
     it.
   - Fail closed: a time or expiry that does not parse keeps the block. The oracle also keeps
     the block when `createdAt` is not a string.
   - A block entry, even a lapsed one, is never read as an own-list acceptance, in either the
     resolver or the oracle.
   - Tests: just before, at and after expiry; an expired block followed by a live one;
     unparsable times; a lapsed block entry that lists the task.
   - Mutations: ignoring expiry in the resolver fails 3 tests; in the oracle, 1.
6. **Handler source assessments.**
   - The fix: the handler `assessSource` adapter reads `resolveBlock` first. A blocked source
     comes back as a `source-authority` assessment with outcome `not-accepted`, reason
     `the principal blocked this source` and no rule.
   - That assessment is recorded, and `Admission.sourceAssessed` adds the own-list resolution
     to the source trace event.
   - Test: through a handler that calls `ctx.assessSource`, with a control.
   - Mutation: 1 test fails.
7. **Reputation.** `tighten()` returns a `blocked` resolution unchanged, so it keeps the same
   object, path and trace basis. The test asserts the full one-step path and `traceBasis`.
   Mutation: 1 test fails.
8. **Matrix note and report.**
   - The CORE-K-3 note now lists exactly what the tests cover, and still says that no trace
     demonstrates it.
   - The row also cites `src/suites/trust-reputation.ts`, `src/gates/inbound.ts`,
     `src/runtime/agent.ts`, `src/engine/run.ts` and the new test file.

Runs (one vitest process, `--maxWorkers=1`, 2048 MB):

- The two test files: 35 tests passed.
- The two test files with the trust tests, `register-freshness`, `conformance-matrix`,
  `labels`, `oracle`, `oracle-snapshot`, `anonymous` and `principal-stop` (which uses the same
  runtime fixture): 17 files, 91 tests passed.
- `engine.test.ts -t "data contracts"`: 7 passed (7 skipped by the filter).
- The `compare.ts` importers (`after-refusal`, `branch-comparison`,
  `mortgage-suite-scenarios`, `transport-bindings`): 4 files, 192 tests passed.
- `check-no-trace-change.mjs` passed after `tsc -p tsconfig.build.json` and
  `copy-generated.mjs`. Typecheck passes, and Biome has no new findings.

## Round 2 review fixes (PR #746, targeted)

The coordinator limited this round to six items. Vetoes on certifiers, registries, rating
services, federation intermediaries and register delegates, and settlement ingress, go to a
follow-up bead. Nine new tests in `test/trust-own-list-block-boundaries.test.ts` cover the
round. Eight of them failed against the dd984487 source. The ninth (a queued message with no
saved intent) was added after the mutation run, and its mutation fails it. Each item has a
mutation check.

1. **Shared actor over-blocking (introduced in round 1).**
   - `resolveBlock` now checks exactly the party it is given; it no longer maps an actor to the
     parties of its keys.
   - A new method, `resolveAddressBlock`, handles outgoing addresses:
     - When the address names a party, that party is the selected binding.
     - When it names only an actor, with a single bound party, that party is checked.
     - With several bound parties and any of them blocked, the address is refused as ambiguous
       (`unresolved`, "Ambiguous recipient.", recorded as `not-authorised` with the own-list
       step) instead of guessing.
   - Inbound, `senderBlock` checks the claimed party, the actor, and the verified `signedBy`
     subject and party exactly.
   - Tests use two keys for one actor, bound to different parties, with one party blocked:
     - The resolver cases.
     - A runtime admission through the unblocked binding: admitted.
     - An outbound release to the named party (`go`) and to the actor only (refused as
       ambiguous).
   - Mutation: guessing the blocked candidate fails 2 tests.
2. **Oracle against gate across expiry (introduced in round 1).**
   - `ComparisonStep` now carries `at`, the engine clock while the step ran, which is the
     gate's decision clock.
   - `scenarioAcceptsRecipient` reads a block at that time, not at the envelope's `createdAt`.
     A missing time keeps the block.
   - Test: an envelope created before the expiry and released after it is accepted by both the
     oracle and the resolver at the same times. A release before the expiry is blocked in both.
   - Mutation: going back to `createdAt` fails 1 test.
3. **Sub-millisecond expiry.** The resolver and the oracle use the exact comparator
   `instantAtOrBefore` from `core/schema.ts`. Tested with an expiry at `.000500Z`: live at
   `.000Z` and `.000499Z`, lapsed at `.000500Z` and `.001Z`. Mutation: millisecond truncation
   fails 1 test.
4. **Queued handoffs and duplicates.**
   - (a) `transmissionRefusal`, used by `checkTransmission`, `transmit` and every resend,
     rechecks the stored envelope's recipient against current blocks before the intent branch.
     `undeliveredOutbound` withholds blocked entries. A stored general-duty message is not
     handed off again to a blocked recipient.
   - Tests: a queued invocation is withheld once its recipient is blocked, and its transmission
     is refused. The same holds for a queued message whose stored entry has no intent.
   - Mutations: removing the recheck fails the no-intent test (with an intent, the existing
     authorisation already refuses). Removing the withholding filter fails 1 test.
   - (b) For a duplicate delivery, the verified sender's block is checked before the cached
     reply is returned. Test: a delivery whose sender is blocked after the first receipt gets
     `rejected` / `not-authorised` with no outbound messages. Mutation: 1 test fails.
5. **Discovered key binding.** `senderBlock` takes the verified `signedBy` binding directly, so
   a WebID-discovered key's party is checked even though the local store does not hold the key.
   - The test calls the private `senderBlock` with a discovered binding. A full WebID runtime
     fixture is outside this contained change.
   - Mutation: dropping `signedBy.party` fails 1 test.
6. **Engine pins built once.** Left as is, because it fails closed. Documented below.

Test changes and runs:

- The round-1 oracle expiry tests now pass the decision time as well, which is the new
  contract. Without a decision time the block stays.
- The two block test files: 44 tests passed.
- The two block test files with the trust tests, `register-freshness`, `conformance-matrix`,
  `labels`, `oracle`, `oracle-snapshot`, `anonymous` and `principal-stop`: 17 files, 100
  tests passed.
- `engine.test.ts -t "data contracts"`: 7 passed (7 skipped by the filter).
- `compare.ts` importers: 4 files, 192 tests passed.
- `check-no-trace-change.mjs` passed after `tsc -p tsconfig.build.json` and
  `copy-generated.mjs`. Typecheck passes, and Biome has no new findings.

## Remaining limits

- No published scenario or trace demonstrates CORE-K-3. Under this brief, new scenarios belong
  to the matrix evidence thread.
- An unsigned or anonymous inbound message names no verified sender, so no sender block applies
  to it. Its claims still meet the source checks, which read the block.
- Reason codes differ by check. A blocked recipient or sender is `not-authorised`. A blocked
  source in claim and handler source checks is `source-not-authoritative`, which is what the
  existing source-check code gives every non-accepted source. Recommend one reason code for a
  block in a follow-up bead, with a trace review.
- The engine builds gate pins and retained registrations once, at setup time. A block that
  lapses later still removes them for that run, which fails closed. The runtime's own checks
  read the block at the time of each message.
- Not covered in this PR (the coordinator is filing a follow-up bead):
  - vetoes on authorities that supply evidence: certifiers, registries and signed mappings,
    rating services, federation anchors and intermediaries, and register delegates;
  - settlement ingress, which does not run the sender block check.
- `outboxMessages` (correlation listing) still lists a blocked entry, because it is not a
  handoff. The duty loop skips a blocked stored message without marking the duty.
- The handler adapter applies only the block. Otherwise it still reads the trust store's source
  rules, not the register (unchanged behaviour, so no trace changes).

## Review round 3

<!-- AUTHORED-BY Codex GPT-6 -->

- Duplicate receipt now rechecks every cached reply that would be handed off using the same
  `recipientBlocked` helper as transmission. If any address is blocked or ambiguous under the
  current own list, receipt returns `rejected` with `not-authorised` and an empty `outbound`.
  The cached reply can be returned on a later retry if the block is lifted.
- The release gate passes the full envelope address to `recipient()` in both branches that
  call it. A reply addressed to an unblocked named party can be released even if that party's
  IRI is also the subject of an actor key for a different, blocked party.
- Both regressions failed on `cadd97da9`. The duplicate returned the cached description after
  `checkTransmission` refused it, and the named-party reply received a recipient `fail`.
  The tests exercise signed `describe` requests and their `description` replies, including
  a named-party reply with no saved intent.

The final Vitest run passed all 148 tests across 10 files. It included both own-list block
suites, the full engine suite, both oracle suites, conformance matrix and claims, inbound
closing, principal stop, and transport bindings.

The engine build, typecheck and `check-no-trace-change.mjs` passed. Under Node 24,
`generate-traces.mjs` rewrote the five baseline mortgage traces' commit metadata and omitted
their authorship markers. It also replaced the 295-row catalogue index with its five generated
rows. The same generator run on the original branch produced byte-identical main traces and
index, and all regenerated linked views matched. No trace events changed because the scenarios
exercise no own-list blocks. The six modified files were restored with `git checkout --` on
those paths. The committed traces and `scenario-runs.json` are clean.
