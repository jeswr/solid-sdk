<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-38) -->
# Brief 60-38 report: suite behaviours with thin evidence

Branch `claude/project-thread-ee3kq8-behaviours`, based on `origin/main` (60-36 not merged).
Nothing is committed. All parties in the new scenarios and tests are fictional.

## Summary

| Item | Result | Matrix |
|---|---|---|
| 1. CM-7 offer withdrawal | Done: behaviour, spec text, scenario, tests. Two-party end and replace tests added. Not done: a new `propose` that names the agreement it replaces. Cooling-off is still a gap (question 1). | CM-7 `partly`, CORE-M-12 `partly` → `met` |
| 2. ID-4/ID-5 rotation | Behaviour and unit tests done. The `mortgage-key-rotation` scenario is **not** published: the scenario schema has no way to express a key change without a new vocabulary term (question 3). | ID-4, ID-5 stay `partly` |
| 3. CORE-K-3 block beats register | Behaviour existed. Now published in `mortgage-selection-refusals` (moved there from the rotation file). | `partly` → `met` |
| 4. CORE-K-4 isolation | Test added. The missing refusal of another principal's state or ledger is added to `AgentRuntime.create`. | `partly` → `met` |
| 5. BL-8 / BL-11 | BL-11 published. BL-8 **not** published: the engine cannot judge the refusal (see below). | BL-11 `partly` → `met`, BL-8 stays `partly` |

## Item 1: CM-7 withdrawal

**Behaviour.**
- `refuse.body` gains an optional `termsDigest`, using the existing `awp:termsDigest` term. It is added to `RefuseBodyShape` in `vocab/answerable.shacl.ttl`, the zod schema, `RefuseBody` and `RefuseBodyNode`. Codegen and package-files were regenerated. There is no new message kind, reason code or vocabulary term.
- `src/core/conversation.ts` accepts a `refuse` that carries `termsDigest` only when all of these hold:
  - the phase is `negotiating` or `awaiting-approval`;
  - an open proposal exists, and its `id` is the `ref`;
  - the proposal is `by` the sender;
  - its digest matches.

  Any other case fails with `protocol-violation`. When the withdrawal is admitted, the conversation moves to `refused` and the open proposal is cleared. A refuse without `termsDigest` takes the unchanged CORE-M-12 path, with the same detail text, so no existing trace changes. The refuse-of-a-describe case (sst-ans.150) is untouched.
- `src/runtime/agent.ts`:
  - Adds `withdrawOffer(conversation)`. It is refused locally with `conversation-closed` once the conversation is terminal, and with `protocol-violation` when the sender has no open offer of its own or the offer is past its `validUntil`. The refusal is recorded as `plan-message-blocked`. Otherwise it emits the signed `refuse` with `reason: "status-withdrawn"`, the offer id and the terms digest, and records `offer-withdrawn` (by `self`).
  - On receipt, an admitted withdrawal records `offer-withdrawn` (by `peer`).
  - A withdrawal that names an offer past its time is rejected with `protocol-violation` before the transition.
  - A later `accept` reaches a terminal conversation and is refused with `conversation-closed`. This already happened on main.
- Engine: a scripted `message` step of kind `refuse` with an empty body calls `withdrawOffer`. Its enum was widened in `src/engine/schema.ts`, `src/engine/run.ts` and `schemas/agent-scenario.schema.json`.
- After agreement: `test/agreements.test.ts` adds a two-party `end` test and a two-party `replace` test. Each case is refused before completion, refused from a non-party, admitted from a party, and then can no longer be collected or changed. A new `propose` that names the agreement it replaces is **not implemented**. The conversation machine refuses a `propose` in `agreed`, and there is no `replaces` term (question 2).

**Tests and whether they failed on main.** I checked by stashing the working tree, running the new files against main, and restoring.
- `test/offer-withdrawal.test.ts`: all 6 fail on main. They cover:
  - the withdrawal is admitted and recorded, and a crossing accept is refused with `conversation-closed`;
  - an accept sent first stands, and the withdrawal is refused with `protocol-violation`;
  - a withdrawal from a stranger or with the wrong digest gives `protocol-violation`;
  - an offer past its time cannot be withdrawn;
  - a withdrawn offer survives a checkpoint and reload on both sides;
  - the pure state machine.
- The two-party end/replace tests **pass on main**: that behaviour already existed in `LocalAgreementCoordinator`.

## Item 2: ID-4 / ID-5 rotation

**Behaviour** (`src/mechanisms/trust.ts`):
- `PinnedKey` gains optional `validFrom` and `validUntil`. The start is inclusive and the end exclusive. Load refuses `validFrom >= validUntil`, compared with `instantBefore`.
- `TrustStoreData.blockedKeys` lists `{kid, from, note?}`. A blocked key never resolves.
- New methods: `keyValidAt(kid, at)` (uses `instantAtOrBefore` and `instantBefore`), `resolverAnyTime(role)` and `keyBlocked(kid)`.
- `resolver(role, algs?, at?)`: a key with a stated window resolves only when `at` falls inside it. Without `at`, such a key fails closed.
- Keys with no window behave exactly as before. Entries without `validUntil` are still accepted.

Where the time comes from:
- Inbound message integrity (`src/gates/inbound.ts`, document and compact paths) resolves at receipt time. A retired key therefore gives `unknown-key`. The fetched-identity-document paths also honour a block.
- `verifyStatement` (`src/mechanisms/statements.ts`) resolves whatever the window, then requires the key to be valid at the statement's signed `issuedAt`, or at the verification time if the statement states none. Otherwise the result is `unknown-key`, following the record-key delegation precedent. The fitness check still judges age.
- `verifyRecordedMessage` (`src/wire/recorded-message.ts`) judges a peer key at the message's own `createdAt` (ID-5 history).
- The sender-rate preflight sites and the register-pin check in `agent.ts` pass the current time.

Every other `resolver(...)` call site (14 sites: agreement credentials, payment mandates and approvals, record-key delegation, evidence items) passes no time. Those sites therefore fail closed for a key with a stated window. No existing fixture has a window, so nothing changes today. If those sites should judge at a signed instant, that needs separate review (question 4).

**Tests:** `test/key-rotation.test.ts` has 7 tests. 6 fail on main. The load-refusal test passes on main only because main's strict schema rejects the unknown `validFrom` key. The tests cover:
- the old key before the change;
- exactly at the change: old key refused, new key admitted;
- a message the old key signed before the change but delivered after it, which is refused;
- the new key before its start;
- an entry with no lifetime, which is still accepted;
- the windowed resolver without a time;
- sub-millisecond and offset instants;
- statements issued inside the old window, at the change, and after it;
- recorded messages judged historically;
- a blocked key: refused inside its own window, earlier admissions kept, and statements refused.

**Scenario not published.** `mortgage-key-rotation` needs a key that changes partway through a run. The scenario format has no field for this. Adding one, for example `trust.keyChanges: [{party, at, lost}]`, needs a new term in the digest-pinned `scenario-v1` context, which the brief forbids. ID-4 and ID-5 therefore stay `partly`, and the notes say why. The ID-4 note also says that enforcing a stated lifetime is a profile choice not yet made.

## Item 3: CORE-K-3

The behaviour already existed: `blocked` → recipient `fail` with reason `not-authorised`. The branch `blocked-though-registered` is in `mortgage-selection-refusals`, not in the unpublished rotation file. In it, Sam's own list blocks North Bank for the prequalification operation while the register authorises the bank, so Sam's agent stops at the recipient check with `not-authorised`. The brief asked for "the reason the existing resolver unit test pins". `test/trust-pinned-mortgage.test.ts` pins only "not accepted", so I used the reason the outbound gate gives for a blocked resolution. Key blocks (item 2) are cited on the same row.

## Item 4: CORE-K-4

`test/principal-isolation.test.ts` runs three runtimes (provider, Ash, Bea) on one `DirectBus` in one process:
- No message id or conversation id of Ash's appears in Bea's saved state, Bea's ledger or Bea's sent wires, and the same holds the other way.
- Ash's delivery, sent to Bea's runtime over the same transport, is refused with `wrong-audience`.
- The two ledgers share no entry hash and no identical record.
- Bea's runtime refuses Ash's mandate with "mandate not issued by the local owner".
- Opening Bea's runtime on Ash's state or Ash's ledger throws.

The first two tests pass on main. The third fails on main because the refusal was missing.

The fix is `claimPrincipal()` in `src/runtime/agent.ts`, which runs right after the state is loaded:
- The state records its principal under the domain key `_principal`. A new `RuntimeState` field was tried first, but the native RDF state snapshot refuses unknown sections.
- A different actor is refused, and so is a different party when both the saved and the new identity name one.
- The ledger's principal is read from the `issuer` of its implementation statements.
- An actor reopened with or without its party is allowed, because `test/prose-reply.test.ts` relies on it.

I found no shared structure that could not be separated.

## Item 5: BL-8 and BL-11

- **BL-11 published.** A new closed carriage fault, `email-footer-altered` (`src/engine/carriage.ts`, `src/engine/schema.ts`, exported schema), edits the footer link in the readable copy. `bad-signature-altered-footer` runs under its own `transport-email` configuration. It combines `triple-changed` on the signed application with the footer edit, and gives `integrity` / `bad-signature` at the lender. As a control, I ran the footer edit alone in a temporary scenario that was deleted afterwards: it gives `human-parity-mismatch`.
- **BL-8 not published.** I built `discovery-selects-another`: the description is re-signed listing only `entry-email`, and Sam's agent accepts `baseline` and `entry-email`. The runtime behaves as the clause says. Sam's agent admits the description and its core sends an `unsupported` notice with `unsupported-configuration`. That notice is a core reply that passes the outbound gate (`go`), not a gate refusal. The engine reported "branch does not diverge from the main path" and could not witness the reason. Publishing it would need a core-level refusal trace event or an engine change, so I stopped and left BL-8 `partly`, with the note naming this.

## Scenarios: expected and observed

Interaction reasons have no check, so the inbound refusals use the precedent of the existing step-down branch: `expect` is `integrity`/`intact` refuse, plus `catalogueExpected` with the interaction reason.

| File / path | Configuration | Expected | Observed |
|---|---|---|---|
| `mortgage-offer-withdrawn` / main | baseline | offer, withdrawal admitted by Sam's agent, recorded | as expected |
| `accept-after-withdrawal` | baseline | lender inbound refuse `conversation-closed` | as expected |
| `withdrawal-by-stranger` | baseline | Sam's agent inbound refuse `protocol-violation` (re-signed: a sender that sent a wrong value) | as expected |
| `withdrawal-after-accept` | baseline | Sam's agent inbound refuse `protocol-violation` | as expected |
| `mortgage-selection-refusals` / main | baseline, transport-email | success | as expected |
| `blocked-though-registered` | baseline, transport-email | Sam's agent outbound stop, recipient, `not-authorised` | as expected |
| `bad-signature-altered-footer` | transport-email | lender inbound refuse, integrity, `bad-signature` | as expected |
| `discovery-selects-another` (dropped) | baseline | Sam's agent `unsupported-configuration` | core `unsupported` notice with outbound `go`; engine: "does not diverge" |

Outlines were recorded with `--record-outlines` for the two new ids only, and I read every entry. The traces are linked runs (`node scripts/run-scenarios.mjs --scenario=<id>`, never `--no-linked`). Only new files were added under `traces/`, `traces/linked/` and `outlines/`; `traces/index.json` and `scenario-runs.json` gained entries.

`node scripts/check-no-trace-change.mjs` reports "Both scenario runs preserve the traces, outlines and manifest rows". I updated its hard-coded manifest total from 295 to 304 runs, with 5 blocked. I re-ran it after every runtime change.

## Totals changed

| Where | Old | New |
|---|---|---|
| `scripts/check-no-trace-change.mjs` manifest | 295 runs, 0 disagree, 5 blocked | 304 runs, 0 disagree, 5 blocked |
| `test/labels.test.ts` manifest paths / traces | 300 / 295 | 309 / 304 |
| `test/labels.test.ts` baseline runs | 178 | 184 |
| `test/labels.test.ts` alternatives (all runs) / transport-* | 117 / 12 | 120 / 15 |
| `test/fixtures-jsonld.test.ts` fixture digests | 154 | 156 (2 digests added to `test/fixtures/fixture-digests.json`) |
| `test/engine.test.ts`, `test/scenario-runs.test.ts` | no fixed totals; counts derive from the files | unchanged |

## Spec wording changes

**`01-core.md` CORE-M-12.** Old:
> A `refuse`, `unsupported` or `indeterminate` MUST name in `ref` a message the recipient sent in the same conversation. If the reference fails this check, the recipient MUST reject the notice as `protocol-violation` and leave the conversation unchanged.

New:
> A `refuse`, `unsupported` or `indeterminate` MUST name in `ref` a message the recipient sent in the same conversation or, from the offeror, its own open offer. If the reference fails this check, the recipient MUST reject the notice as `protocol-violation` and leave the conversation unchanged.

**`18-commitments.md` `signed-offer-acceptance`** (a new bullet before "A change after agreement…"). Old: no text. New:
> Before acceptance, the offeror may withdraw its offer with a signed `refuse` whose `ref` is its `propose` and whose body names the offer's terms digest. The offeree admits it only from the offeror, while the offer is open (not accepted, countered or past its time), and with the matching digest. Anything else is refused with `protocol-violation`. A later `accept` of the withdrawn offer is refused with `conversation-closed`. An agent that sent its `accept` before the withdrawal arrived refuses the withdrawal with `protocol-violation`. Each side records the withdrawal and any refusal.

**`12-identity.md` `pinned-key`.** Old:
> Keys are rotated by publishing a new register entry or a new signed entry for the principal's list. The old key stays valid for messages signed before the change.

New:
> Keys are rotated by publishing a new register entry or a new signed entry for the principal's list. The old entry's end and the new entry's start are the same instant; a start is inclusive and an end exclusive. A message is judged when it is received, so the old key verifies no message received from the change on. A statement signed with the old key is accepted only when its signed issuance instant falls inside the old key's window, and the fitness check still judges its age. A lost or stolen key is replaced the same way, with a block entry for the old key from the time of loss. A blocked key verifies nothing that is not already admitted, whatever its dates say.

## Matrix rows

| Row | Old | New | Evidence |
|---|---|---|---|
| CM-7 | partly | partly | withdrawal traces and tests, two-party end/replace tests; gaps: replacing `propose`, cooling-off term |
| CORE-M-12 | partly | met | `withdrawal-by-stranger`, `withdrawal-after-accept` traces (`protocol-violation`) |
| ID-4 | partly | partly | `test/key-rotation.test.ts`; no rotation trace; lifetime enforcement not decided |
| ID-5 | partly | partly | `test/key-rotation.test.ts`; no trace |
| CORE-K-3 | partly | met | `blocked-though-registered` traces (`not-authorised`) |
| CORE-K-4 | partly | met | `test/principal-isolation.test.ts` (the clause asks for no check, so no trace is needed) |
| BL-8 | partly | partly | note now names the engine limitation |
| BL-11 | partly | met | `bad-signature-altered-footer--transport-email` trace (`bad-signature`) |

## Questions for the maintainer

1. **Cooling-off.** No vocabulary term states a cooling-off right in the terms, and the brief forbids new terms. Should one be added, for example an `odrl:Duty` or `awp:coolingOffPeriod`?
2. **Replacing an agreement through the conversation.** "A new `propose` that names the agreement it replaces" has no `replaces` term on `propose`, and the conversation machine refuses a `propose` once `agreed`. Which term should carry it, and should it reopen the same conversation or start a new one?
3. **Rotation scenario.** Should the scenario context gain a key-change field, for example `trust.keyChanges: [{party, at, lost}]`, so that `mortgage-key-rotation` can be published? It would change the digest-pinned `scenario-v1` context.
4. **Time at the other resolver sites.** Agreement-credential, payment-mandate and approval, and record-key delegation verification pass no time, so they now fail closed for windowed keys. Should each be judged at its own signed instant?
5. **Register-carried keys.** Rotation is implemented for pinned keys. Keys carried in register answers rotate through register entries, and no window is enforced on them yet. Should register entries carry key windows too?
6. **A withdrawal that crosses an acceptance.** As the brief specifies, the offeror (withdrawn, refuses the late `accept`) and the offeree (accepted, refuses the withdrawal) end with different views. The spec binds both only once the offeror admits the `accept`. Should the offeree treat its own `accept` as non-binding until it gets a `receipt`, and say so in the commitments text?
7. **BL-8 trace.** Should the core's `unsupported` closing notice emit a decision-like trace event, so that discovery-selection refusals can be published and judged?

## Checks run (from `packages/agent-reference`, `PATH=/opt/node24/bin:$PATH`)

- `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`: ok.
- `pnpm run -s typecheck`: exit 0.
- `npx biome check --diagnostic-level=error <changed files>`: exit 0. The generated `schemas/agent-scenario.schema.json` is left as `export-schemas` writes it; it fails biome on HEAD too.
- `node ../../scripts/check-agent-layers.mjs`: "Agent layer guard passed".
- `node scripts/check-no-trace-change.mjs`: no change to existing files.
- `node scripts/export-schemas.mjs --check`: ok. `node scripts/check-fixtures-jsonld.mjs`: 156 checked, 0 failed. `node scripts/migrate-fixtures-jsonld.mjs --check`: 156 verified.
- Vitest, one file at a time (`NODE_OPTIONS=--max-old-space-size=2048 npx vitest run <file> --maxWorkers=1`), all passing:
  - new files: offer-withdrawal (6), key-rotation (7), principal-isolation (3), behaviour-scenarios (4);
  - required: agreements (11), conformance-matrix (16), labels (5), fixtures-jsonld (10), scenario-runs (18 + 1 expected fail), inbound-closing (8), capabilities (8), engine `-t "data contracts"` (7), engine `-t "loads every declared case"` (1);
  - also run for the trust and state changes: wire, trust-pinned-mortgage, did, webid, authenticity-origin-proofs, transport-bindings, agreement-credential, admitted-facts, assessment, capabilities-b-adversarial, content, dataset-query, durable-capabilities, email, general-duties, implementation-statement, joint, loadable-stores, no-step-down, payment-mandate-reload, person-reliance, principal-stop, proofs, prose-reply, runtime-graph-ingress, sender-rate, single-use, state-rdf, trust-rdf.
- `test/state-file-format.test.ts` runs out of memory in one worker at test 22 of 43, both on this branch and on main with the working tree stashed. It is pre-existing and unrelated; the failing test passes on its own.
- `apps/agent-chat`: `pnpm run typecheck` exit 0; `NODE_OPTIONS=--max-old-space-size=3072 pnpm test --maxWorkers=1`: 14 files, 253 tests passed.

## Review fix (60-38b)

<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38b) -->

- **Withdrawal (CM-7, CORE-M-12).** Withdrawal wins when the messages cross. The offeror
  rejects the acceptance with `conversation-closed`. The offeree admits the authenticated,
  digest-bound notice, clears the agreement, duties and pending releases, and records attempted
  effects in `agreement-voided`. The tests deliver the messages in both orders. Signing and
  the record mirror must succeed before the offer closes locally. Invalid withdrawals are
  refused with `protocol-violation`, including after expiration or closure.
- **Key windows (ID-4, ID-5, sst-ans.171).** Historical verification uses the first local
  receipt of exact bytes in the ledger or saved record. Fresh items use the verifier's clock.
  Local actor pins and blocks govern compact and native fetched-key verification, and
  recorded proofs enforce blocks even when an own key is available. Outbound recipient and
  endpoint checks use current pins. Agreement credentials, payment proofs and record-key
  delegations resolve keys with a time. The Turtle trust store preserves windows and blocks.
- **Principal isolation (CORE-K-4).** Actor and party binding is checked on reopen. An
  unmarked nonempty snapshot needs a locally signed outgoing envelope or a verified,
  locally signed implementation description in its checkpointed ledger. The description
  binds both actor and party. Tests include a forged signature and a persisted Errand
  checkpoint with real activity and the pre-PR state layout.
- **Published evidence.** Re-recorded only `mortgage-offer-withdrawn` and
  `mortgage-selection-refusals` with linked runs. The stranger branch uses a third party's
  signature, the wrong-message case has its own branch, and the footer-only control gives
  `human-parity-mismatch`. The manifest has 306 runnable paths, 5 blocked and no disagreement.
  Explorer was reimported from the engine output. CORE-K-3 is `partly` because complete
  coverage of all key paths is still open. CORE-K-4 and BL-11 remain `met`.

### Verification

- Compiled with `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`.
  Package typecheck, lint, RDF pipeline, schema and fixture checks, and the agent-layer guard
  passed. The reference generator produced five traces. Those writes were restored before
  recording the two changed scenarios. The trace-preservation guard passed with 306 runs.
- Focused Vitest files passed individually at 2 GB, including withdrawal, key rotation and
  recorded proofs, principal isolation, behaviour scenarios, agreements and agreement
  credentials, payment mandate reload, trust and state RDF, record RDF, implementation
  statements, graph ingress, closing notices, capabilities, WebID, DID, sender rate, prose
  replies, conformance, labels and fixture checks. Scenario runs passed with one expected
  failure. All 16 temporary barrier mutations caused the targeted checks to fail. The
  source was restored and the focused checks passed again.
- Explorer imported 306 traces and passed 96 tests. Errand passed typecheck and all 254
  tests, including the pre-PR checkpoint regression.
- The state-file format suite passed 42 cases when split. Its 3,000-reference case
  exhausted the 2 GB heap both in the combined run and in isolation. The optional state
  corpus run was interrupted to prioritize the requested checks.

## Re-review fix (60-38c)

<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38c) -->

- A valid crossing withdrawal voids the agreement even when it arrives after the
  offer deadline. An acknowledgement from the offeror prevents the withdrawal.
  The offeree clears duties and pending plans and records attempted effects.
- Legacy adoption uses the party named in signed evidence. An actor-only ledger
  description can establish the actor as its own party. A different party needs
  independent evidence from the saved outbox.
- Approving a fetched sender pins the exact actor key that verified the held
  message. The window starts at local receipt. Compact and native document tests
  cover a restart while held, one delivery, one approval use and pin restoration.
- Record-key delegations keep their local provisioning time in the trust file.
  Restart tests cover provisioning before and at signer retirement. Undated
  legacy entries use the local time when loaded or written.
- Updated the Core, Identity and Commitments specs and their conformance rows.
  Regenerated the RDF store model for the saved key and provisioning timestamp.

### Verification

- All four barrier mutations triggered their targeted assertions and were
  reverted. Moving the deadline check rejected the delayed crossing. Substituting
  the caller’s party opened the wrong snapshot. Skipping the key pin re-held both
  message formats. Replacing provisioning time with load time dropped the valid
  delegation after restart.
- TypeScript compilation and generated-file copy, package typecheck and lint,
  agent-layer guard and trace-preservation guard passed. The reference trace
  generator exited 0 and wrote five traces. Its writes were restored with the
  requested Git commands, using a temporary index for the read-only worktree
  index.
- Vitest passed 127 tests across 16 reference files, run individually with
  one worker and a 2 GB heap. The files cover offer withdrawal, principal
  isolation, key rotation, trust and state RDF, store vocabulary, record-key
  challenges, principal stop, DID, WebID, agreements, inbound closing,
  conformance, codegen drift, behaviour scenarios and loadable stores.
  The Errand pre-principal-marker checkpoint regression also passed.
- An isolated linked run reproduced all five `mortgage-offer-withdrawn` paths.
  The compact trace commit metadata reflected the current HEAD. The events,
  linked traces, outlines and manifest rows matched the published artifacts,
  so no explorer import was needed.

## Third re-review fix (60-38d)

<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38d) -->

- **Crossing withdrawal.** After the offer deadline, withdrawal requires a saved
  `crossingEligible` marker and no offeror acknowledgement. The offeree writes the
  marker when it sends its acceptance. A legacy agreement keeps the offer deadline
  even if a discovery-verified acknowledgement cannot be restored after restart.
- **Trust approval.** The pin binds the approved fingerprint, sender and purpose.
  Its expiry is the earlier of the held message deadline and the signed approval
  deadline. Compact and native message retries try the saved key before discovery.
  Admission consumes the approval and hold in the same state checkpoint. A rejected
  retry keeps both. Record anchors still resolve through the general trust store.
- **Delegation files.** Legacy Turtle and JSON files with an undated delegation load
  with one setup warning per file read. The verifier checks those delegations at local
  load time. New writes include the provisioning time.
- Updated the Identity and Commitments specs and conformance rows. Defined the local
  agreement marker in the store vocabulary and regenerated its input lock.

### Verification

- TypeScript compilation and generated-file copy, package typecheck and lint, the RDF
  pipeline, agent-layer guard, and schema export check passed.
- The trace-preservation guard passed. The reference trace generator exited 0 and wrote
  five traces. The trace directory and manifest were restored with the requested Git
  commands using a temporary Git index.
- Each of the four temporary barrier mutations failed its targeted regression and was
  reverted. Removing the crossing marker requirement admitted the legacy withdrawal.
  Installing the scoped key in the general resolver verified the record anchor.
  Consuming the decision early dropped the rejected hold. Requiring the provisioning
  field refused the undated Turtle file at load.
- After restoring the mutations, 84 tests passed across ten reference files. Coverage
  included offer withdrawal, key rotation, trust and state RDF, principal stop,
  agreements and agreement credentials, conformance, store vocabulary, and codegen drift.
- The full `apps/agent-chat/test/host-persist.test.ts` file passed all 107 tests,
  including the pre-principal-marker Errand checkpoint regression. Vitest used
  one file at a time, one worker, and a 2 GB heap throughout.

## Test fix (60-38e)

<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38e) -->

- The CI log attributes 21 failures to `no-step-down` and five to the other
  files. The floor, admitted-fact and notification-duty fixtures now seed
  `domain._principal` with the actor and party that the runtime would save.
  The fixtures keep their existing checkpoints, legacy floor layouts and
  assertions. `claimPrincipal()` and `principal-isolation.test.ts` are unchanged.
- The pre-merge step-down revision `2b0975930` could persist a genuine snapshot
  without signed ownership evidence. In the ownership-relevant fields it had
  `version: 1`, no `domain._principal`, `outbox: {}`, and
  `strongestConfigurations: { [retainedParty]: { configuration, lastSeenAt } }`.
  Both `configurationEvictions` and `configurationEvictionTimes` were absent.
  The file snapshot pinned `ledgerAuditHead: { seq, hash }` to a ledger containing
  `configuration-memory-evicted` rows of shape `{ type, party, lastSeenAt, at }`
  with no `implementation-statement` activation. Inbound settlement admission
  could write this floor and checkpoint without issuing a reply. The first
  mainline merge of step-down (`befd4ac9b`) already wrote a signed activation before
  eviction records. The pre-merge shape remains refused unless it carries signed
  evidence naming the local principal. A party in an eviction row identifies the
  peer whose floor was evicted and supplies no proof of the store's owner.
- `891977653` removed the preliminary mandate check from the blocked-lender path
  after main put the recipient block first. The scenario outline already reflects
  that change. Updated only its engine-object digest and the matching decision in
  the 182-path oracle. No scenarios, traces or outlines were regenerated.
- The record corpus encountered `offer-withdrawn` in the withdrawal scenario.
  It now has a typed RDF payload and store shape. The codec still reads and
  verifies the earlier canonical `UntypedRecord` encoding, preserving the sealed
  data and field order. The corpus ratchet is unchanged.

### Verification

- TypeScript compilation with `tsconfig.build.json`, generated-file copy,
  package typecheck, lint and the agent-layer guard passed. All 156 engine-object
  fixture digests checked out.
- The ten requested focused files passed all 158 tests with one worker and a
  3 GB heap. The record RDF, store vocabulary and codegen files passed another
  37 tests under the same settings.
- The full two-worker run at 3 GB reported 2,283 passed, three failed, one
  expected failure, 50 skipped and one worker error across 2,359 discovered
  tests. The ledger corpus passed, re-verifying 36,341 entries. The worker ran
  out of heap in the existing state-file test for three 3,000-reference holds,
  leaving 22 cases in that file without a result. The sandbox denied a loopback
  bind, so the real-socket test skipped itself.
- `trace-compact.test.ts` and `traces.test.ts` failed because the two committed
  `blocked-though-registered` traces reference decision views absent from their
  linked tables at `159ebe382`. The trace files and tables were left as checked
  in. The default Node configuration also ran the browser signing spy case
  without the browser platform alias provided by the dedicated test config.
- The isolated state-file run passed all 43 tests with a 6 GB heap. The
  dedicated browser configuration passed all 11 tests with a 3 GB heap.

## Merge main #743 (60-38f)

<!-- AUTHORED-BY Codex GPT-6 (Brief 60-38f) -->

- Resolved the 12 conflicted files in the worktree. Kept all 14 of main’s
  published envelope, fee and authority refusal paths and all 11 offer
  withdrawal and lender selection runs from #745.
- Preserved the common manifest and index order, then appended the new rows
  in scenario, configuration and declared branch order, as used by the runner.
  The merged manifest has 327 rows, with 322 published traces and five blocked
  paths. The trace index matches the published filenames and event counts.
- Regenerated the 196-path oracle with the snapshot tool. Every decision matched
  the corresponding staged entry. In the blocked lender path, the recipient
  check follows the principal instruction directly and stops the send as
  `not-authorised`. Both published transport variants resolve their linked views.
- Kept main’s matrix evidence, combined the closing-notice evidence with the
  CM-7 exception and withdrawal traces, and retained the branch’s key rotation
  and historical verification evidence for ID-4 and ID-5.
- Recomputed all 159 engine-object fixture digests with the migration test’s
  loader and digest method. All values matched their staged entries.

### Verification

- TypeScript compilation, the generated-file copy, typecheck, lint, and the
  agent-layer guard passed. Lint reported existing diagnostics and the RDF
  pipeline reported zero failures.
- The trace-preservation guard passed both targeted checks in a temporary
  copy. Published trace and outline files in the worktree retain their
  source-branch bytes.
- All 130 tests passed across 11 focused files with a 3 GB heap and one
  worker. The run included the refusal scenarios and oracle snapshot tests.
- `git diff --check` passed and the conflict-marker scan found no matches.
  The lead still needs to stage the 12 resolutions and the report, then
  commit the merge.

## Merge main #758 (60-38g)

<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38g) -->

- Merged main’s split decoding and verification, restore cache, and all three
  cache budgets with #745’s receipt-time key resolution for JSON-LD and legacy
  compact JWS proofs. Both checkpoint restore paths pass the runtime clock.
- Kept one cache entry per proof. A cache hit resolves the pinned actor key at
  the requesting runtime’s receipt time and compares the full pin. A missing or
  changed pin triggers fresh verification with that runtime’s trust store. This
  preserves shared verification for equivalent pins and keeps the same budget
  accounting across runtimes.
- Extended the wire test to verify one signature for callers with equivalent
  historical pins and to reject the same cached proof for a receipt at the
  revocation boundary. The test also checks the no-receipt fallback after
  revocation, trust-role isolation, and independent datasets.

### Verification

- Reference TypeScript compilation, generated-file copy, typecheck, and lint
  passed. The RDF pipeline reported zero failures.
- The 23-file reference run with one worker and a 3 GB heap passed 22 files,
  including the wire regression and cache budget test. The worker ran out of
  heap in `state-file-format.test.ts`, leaving 22 cases unfinished. All 43
  tests in that file passed on an isolated rerun with one worker and a 6 GB
  heap, covering every case in the requested reference set across both runs.
- Agent-chat typecheck and lint passed. All 22 engine tests passed with one
  worker and a 3 GB heap. Both linters reported existing diagnostics.
- The agent-layer guard and `git diff --check` passed. The two resolved files
  are free of conflict markers. Staging and the merge commit remain with the lead.

## Merge main #762 (60-38h)

<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38h) -->

- Resolved the three conflicted files against `9d0020825`. The runtime checks
  the saved principal and evaluates snapshot freshness before capturing saved
  approvals. It keeps receipt-time recorded-message verification, ledger
  recovery from a verified prefix, re-parked approval prompts, and main’s
  CORE-K-3 authority checks and release rechecks.
- A mirrored withdrawal stages `message-release-intended` and
  `offer-withdrawn` before the final flush, with the conversation transition
  deferred. A successful flush or recovery lets publication close the offer,
  insert the outbox entry, append `message-out`, and announce the release in
  that order. If the final check returns unavailable, the runtime removes the
  retained message proof and view, appends `message-release-aborted`, and
  leaves the offer open. An unmirrored withdrawal also announces after the
  record barrier. Main’s relayed path still mirrors its delivery row and
  rechecks bindings before publishing, and the pod-pointer path still
  announces through its reference callback.
- CORE-K-3 keeps the blocked-lender traces and historical key tests alongside
  main’s supplying-authority evidence. Merged fixture entries and provenance
  from both sides. The fixture migration loader and digest function verified
  all 163 entries, including main’s revised `mortgage-main`. Only main changed
  that fixture relative to the merge base, and the migration count already
  matched the merged inventory.

### Verification

- Node 24 TypeScript compilation, generated-file copy, package typecheck,
  lint, and the agent-layer guard passed. The RDF pipeline reported zero
  failures. Biome reported 743 warnings and 764 informational diagnostics.
- The withdrawal and conformance matrix files passed 29 tests. The withdrawal
  regression exercises a failed final mirror flush and a recovered retry,
  and checks the abort record, saved proof cleanup, and publication order.
- The requested Vitest run covered 25 files, including all 17 main-changed
  `.test.ts` files. With one worker and a 3 GB heap, 439 tests passed and
  10 optional native result-proof tests skipped.
- `git diff --check` passed against both merge parents. The worktree files
  have no conflict markers, and the published traces, outlines, and run
  manifest match the merge index. The lead still needs to stage the edits,
  commit the merge, and run `node scripts/check-no-trace-change.mjs`.

## Withdrawal mirror order (60-38i)

<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38i) -->

- Relayed releases stage `offer-withdrawn` before the final record checks and
  publish only after the mirror and binding checks succeed. An aborted release
  compensates the staged withdrawal with `message-release-aborted` for the same
  message ID and leaves the offer open.
- A non-relayed withdrawal clears its staged proof and retained view and records
  `message-release-aborted` when the final record check fails. A rejected flush
  or recovery still propagates the original error. The action debit follows the
  pre-existing rule for ordinary non-relayed releases, which retain the debit
  after a failed final record check.
- The regressions check the mirror and outbox at relayed publication, verify the
  mirror receives the compensating abort, and exercise cleanup and a successful
  retry after both a rejected flush and a rejected recovery.

### Verification

- Node 24 compilation, generated-file copy, typecheck, lint, and the agent-layer
  guard passed. Lint reported 743 warnings and 767 informational diagnostics.
  The RDF pipeline reported zero failures.
- All 124 tests passed across the seven requested reference files. The 15 pod
  mirror tests and the 61 matching gate-adapter tests also passed. Each run used
  one worker and a 3 GB heap.
- `git diff --check` passed. All requested work is complete in the worktree.
