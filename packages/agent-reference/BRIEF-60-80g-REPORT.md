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
- The gates already treat `blocked` as a failure (anything other than `accepted` fails), so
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

## Remaining limits and recommended follow-ups

- The outbound gate (`src/gates/outbound.ts`, `recipient()`) passes a recipient without asking
  the resolver when there is no task (`!resolver || !task`, "reached through the key pinned
  when introduced"). If a resolver exists but no task is known, an own-list block of that party
  is not read on this path. Recommend a bead that makes the gate ask `blockedBy` (or the
  resolver) before this shortcut.
- The engine's comparison oracle (`src/engine/compare.ts`, `scenarioAcceptsRecipient`) still
  reads only the first own-list entry for a recipient. No scenario declares a block, so it
  agrees with the engine today. Recommend aligning it with "any blocking entry" when a
  scenario with a block is added.
- No published scenario or trace demonstrates CORE-K-3. Under this brief, new scenarios belong
  to the matrix evidence thread.
