<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-35) -->
<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-35b) -->
<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-35c) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-35d) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-35e) -->

# Brief 60-35 report

## Runtime changes

- **sst-ans.156.** Outbound content now requires a credential verified during that
  send. The runtime matches the verified statement to the retained fact by
  statement ID and statement digest, then checks the digest of the actual part
  bytes. The credential must still be attached to the outgoing message and pass
  its existing disclosure and distribution-terms checks for the actual
  recipient and release purpose. A pod pointer cannot serve as the credential
  for a relayed part.
- **sst-ans.157.** Release requires current source authority, organisation key
  and status checks where configured, and the reliance profile's validity-window
  and age checks. Fitness uses the same effective profile as admission,
  including rules installed by operation handlers. Release also enforces the
  recorded admission purpose and task.
  Admission retains the task and the fallback subject used for source checks in
  both checkpoint formats. Earlier checkpoints retain their recorded task
  context. The runtime uses specific refusal codes when the gate provides them.

The runtime-authored reply exemption still uses the reply intent and its exact
byte digest.

## Review references on the branch base

The branch starts at `origin/main` (`fc8e74d4f`). The local ref named `main`
points to `5482abfe2`, which predates these files.

| Review reference | Location at `origin/main` |
| --- | --- |
| Outbound credential assessment and content binding | `src/runtime/agent.ts:11357`, `:11462` |
| Recognised credential filter | `src/mechanisms/selective.ts:169` |
| Outbound claim release and retained item terms | `src/gates/outbound.ts:3244`, `:3320`, `:3342` |
| Admission fitness, storage and precedence removal | `src/gates/inbound.ts:2237`, `:2422`, `:2446`, `:1260`, `:1278` |
| Checkpoint restoration | `src/gates/common.ts:204` |
| Reliance fitness | `src/gates/quality.ts:81` |
| Errand page publisher | `apps/agent-chat/src/engine/host/world.ts:1107` |
| Reference test | `test/prose-reply.test.ts:736` covers missing statement binding. The repeat-publish regression was on the reviewed branch. |
| Host test | `apps/agent-chat/test/engine.test.ts:36` exercises store checkout. The two repeat-checkout cases in `apps/agent-chat/test/host-persist.test.ts` were on the reviewed branch. |

## Conformance

Updated the UNS-1 row in `conformance/04-unstructured-content.json` with the
runtime checks and regression tests. The full clause, including its reference
implementation note, reads:

> **UNS-1. It may travel.** A message MAY carry unstructured content as a content part with a
> media type and a digest. The message proof covers the digest, so integrity and authorship
> are established exactly as for claims.
>
> A content part an agent wrote itself needs no separate signed statement: the message proof
> and the authorship mark establish who wrote it. A relayed part still needs its author's
> statement.
>
> The reference runtime checks each relayed part against a credential verified in the same
> release. The signed statement must match the admitted statement by identifier and digest,
> bind the actual content bytes, remain fit and authoritative, and allow distribution to
> the actual recipient for the release purpose. The release also respects the purpose and
> task scope recorded at admission.

## Verification

All eight final regression cases failed against `origin/main`. Seven cases
released the part when they should have refused it: an attachment outside
credential verification, elapsed `validUntil`, elapsed maximum age, expired
source authority, withdrawn organisation status, a different admission purpose,
and a different admission task. The eighth case refused the attached statement
when another admitted statement with the same content bytes came first.

- Reference compilation with `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`
  and `pnpm run typecheck` passed.
- The binding, prose reply, labels, JSON-LD fixtures and conformance matrix suites
  passed 87 tests. The engine data-contract filter passed all five selected tests.
- The binding suite passed all eight cases with `AWP_STORE_RDF=1`.
- Agent Chat typecheck passed. The full single-worker suite passed all 254
  tests across 14 files and met its coverage thresholds. That run started
  before the final change to reuse the effective reliance profile. The
  four-flow shopping test, including the store-page checkout, passed again
  against the final build.
- `node scripts/check-no-trace-change.mjs` passed for `mortgage-core` and
  `pay-an-invoice`. Git reports no changes in traces, outlines or the run
  manifest.
- Paired runs against `origin/main` produced identical results and linked
  evidence across all 34 baseline paths in the 14 scenarios with content parts.
  A direct comparison with the committed files found pre-existing differences
  in `discharge-letter` and `mortgage-main` that also occur on `origin/main`.
- Biome at error level and `git diff --check` passed.

## Review fix (60-35b)

This section answers the GPT review (FAIL) and the Fable review (PASS with mediums) of
`c21cd6d28`.

### Changes

1. **One release purpose (GPT high).** `releasePurpose()` in `src/gates/outbound.ts` is the
   single helper. The intent's purpose and the purpose the body declares must agree when both
   are present; otherwise the release is refused with `purpose-not-permitted`. If neither is
   present, the conversation's purpose is used. `startInvocation` builds the signed body with
   the helper and refuses on a conflict. The content binding and the outbound gate's
   distribution-terms check call the same helper on the same inputs, and each refuses a
   conflict as well. A stricter version also refused a conflict between the body and the
   conversation purpose, but it broke `mortgage-core` (`decision-request-arrives` stopped with
   `purpose-not-permitted`), so the conversation purpose is only a fallback. Taking the body
   purpose before the conversation purpose leaves every committed trace unchanged.
2. **Expiry during the wait (GPT medium).** One recheck runs at three points. It confirms
   intact bytes, a still-attached binding credential, an unchanged admitted fact, and current
   fitness (validity window and maximum age). The points are: after document preparation;
   after recipient verification and the first record wait, before anything is staged; and
   inside the staged release, after the record mirror's last flush and just before the outbox.
   A refusal at the third point undoes the staged conversation state, the record entry, the
   retained view and the transfer duty. It records `message-release-aborted` with the reason,
   following the pod-grant failure path. Source authority and organisation status are not
   looked up again after the wait, because those lookups are asynchronous and would add a
   wait of their own. They are checked once per release, as before.
3. **Admission scopes are a set (Fable medium).** `contentAdmission` now holds
   `scopes: [{ task, purpose?, sourceSubject? }]`, with one entry per real admission. A
   re-admission of the same statement bytes appends its own scope (deduplicated) and keeps the
   earlier ones. Different bytes under the same identifier start fresh. Release needs a scope
   whose task equals the release task and whose purpose equals the release purpose. A scope
   without a purpose matches nothing. That scope's `sourceSubject` is used for the source
   check. Facts saved before this change fall back to their admitting delivery's task and
   admitted purpose. The context-membership fallback was removed because it matched host
   admissions in the `*` context.
4. **No wildcard (Fable medium).** `*` is gone, with no opt-in. The scope task is the gate
   task id, else the admission's task id (for message evidence, the admitting conversation),
   else the pod reference path's own task (`gates.taskId ?? reference.ref`, passed through a
   private `contentTask`). A host admission with no task id records no scope, so its content
   cannot be relayed at all. That is the fail-closed choice. Errand's publisher passes
   `taskId` and sets a gate task id, so it is unaffected.
5. **Pod pointer.** The old late check after `accessGrants` could not be reached. Relayed parts
   only ever travel on start plans (invoke or propose), and the pod-grant path needs a
   `deliver`. It is replaced by an early refusal (`evidence-invalid`) of any relayed content
   whose intent carries `parameters.access`, whether or not a pod is configured. The
   attachment clause of the final recheck also covers pointer substitution in the staged
   release.
6. **Authored copies (Fable low).** An authored reply part whose digest equals the
   `contentDigest` of an admitted fact, a precedence hold or a reliance hold is refused with
   `evidence-invalid`.
7. **Normative UNS-1 (Fable low).** Old wording:

   > The reference runtime checks each relayed part against a credential verified in the same
   > release. The signed statement must match the admitted statement by identifier and digest,
   > bind the actual content bytes, remain fit and authoritative, and allow distribution to
   > the actual recipient for the release purpose. The release also respects the purpose and
   > task scope recorded at admission.

   New wording:

   > A sender MUST NOT release a relayed part unless a credential attached to the same message
   > was verified during that release and its statement is the admitted statement (same
   > identifier and digest), binds the digest of the bytes sent, is still fit for use and from
   > an authoritative source, and has terms that allow distribution to the actual recipient for
   > the release purpose. The release purpose is the one purpose the message is signed under: a
   > message whose action and body name different purposes MUST be refused. The release MUST
   > fall within a purpose and task recorded at a real admission of that statement. An admission
   > without a task records no scope, and a later admission adds its own scope without widening
   > an earlier one. The sender MUST recheck the statement's fitness after every wait and before
   > the message is published. A part the sender presents as its own MUST NOT carry the bytes of
   > relayed content it holds.

   The UNS-1 row's `reasons` now lists `evidence-invalid`, `structured-form-required`,
   `stale-data`, `method-not-accepted`, `missing-context`, `malformed`,
   `source-not-authoritative`, `source-unknown`, `lookup-failed`, `status-withdrawn`,
   `purpose-not-permitted`, `excessive-scope`, `not-authorised` and `prohibited`.

### Mutations

Each mutation was applied to the source, the named cases in
`test/outbound-content-binding.test.ts` were run, and the source was restored.

| Mutation | Result |
| --- | --- |
| A1 drop the purpose refusal when building the signed body | killed |
| A2 drop the binding's purpose refusal | survived: the body refusal runs first on this path |
| A3 drop the outbound gate's purpose refusal | survived: the body refusal runs first on this path |
| A4 restore the plan-first body purpose only | survived: the binding helper still sees the conflict and finds no release purpose |
| A5 restore the pre-fix purpose chains at all three sites | killed |
| B1 drop the recheck after recipient verification and the first record wait | killed (verifier delay; the later recheck fires only after `message-out`) |
| B2 drop the recheck after the staged-record mirror | killed (mirror delay on the second flush) |
| B3 drop the fitness clause of the recheck | killed (both wait cases) |
| C1 last writer wins for admission scopes | killed |
| D1 default task back to `*` and `*` matching any task | killed |
| E1 drop the pod-access refusal for relayed content | killed |
| F1 drop the derivation source recheck | killed |
| G1 drop the attachment clause of the recheck (evidence changed after the first check) | killed |
| G2 drop only the post-prepare recheck call | survived: the recheck after the waits repeats it before the outbox |
| H1 drop the outbound actual-recipient terms stop | killed |
| I1 drop the signer-is-issuer check | killed |
| I2 drop the claim-evidence stop and the binding verdict refusal (bad signature) | killed |
| I3 drop only the binding verdict refusal | killed |
| J1 drop the statement digest comparison in the binding lookup | survived: the recheck's unchanged-fact comparison refuses first |
| J2 drop that comparison in the lookup and in the recheck | killed (the outbound gate's own digest stop would fire, and the test pins that the binding refuses first) |
| K1 keep a superseded statement in memory | killed |
| L1 drop the authored-copy refusal | killed |

### Tests

New cases in `test/outbound-content-binding.test.ts` (22 cases in total): differing plan and
intent purposes; expiry during recipient verification; expiry during the staged-record
mirror; a scope set kept across a host re-admission and a re-admission in another
conversation; no scope for an admission without a task, also after a restart; one
conversation only, also after a restart; pod access; a by-source derived statement whose
input source lapses; evidence removed between the first check and preparation; terms that
deny the actual recipient; a bad signature and a wrong signer; changed bytes under the
admitted identifier; a superseded statement; and an authored reply copying held relayed
content.

- `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`, `pnpm run -s typecheck`: pass.
- `node scripts/check-no-trace-change.mjs`: traces, outlines and manifest rows preserved.
- Single-worker vitest: outbound-content-binding 22/22 (also with `AWP_STORE_RDF=1`),
  prose-reply 48/48, content-parts 4/4, claim-failures 14/14, derive 12/12,
  conformance-matrix 16/16, conformance-claim 26/26, mortgage-suite-scenarios 9/9.
- Biome at error level on the changed files: exit 0. `node scripts/check-agent-layers.mjs`: pass.
- Agent Chat was not run. Its dependencies are not installed in this worktree.

## Review fix (60-35c)

This section answers the GPT re-review (FAIL) and the Fable re-review (PASS with lows) of
`be3af9fe0`.

### Changes

1. **Nothing irreversible before the last recheck (GPT).** For a release that carries relayed
   content, `announce()` now runs after the record mirror's last flush and the final recheck,
   with no wait in between. `announce()` records the outbound gate's `go` decision, consumes
   the approval and emits the transport `message-out` event with the packet. The `message-out`
   ledger record stays before the flush as the write-ahead record, so the ledger of a
   successful release is unchanged and every committed trace is preserved. The `go` decision of
   such a release reaches the mirror at the next flush, as on the pod-reference path, which
   already announces after publishing. A refusal at the last recheck now also undoes the action
   counted against the task budget, the identifiers remembered for the conversation and any
   notification duty created for the message, alongside the earlier undo, and records
   `message-release-aborted`. The record audit treats `message-release-aborted` like a gate
   decision that is not `go`: the aborted release's authorisation decision and checks cannot be
   used to judge a later release. Releases without relayed content keep the old order.
2. **Saved single-scope admissions (GPT).** `contentScopesOf()` in `src/gates/common.ts` reads
   the `c21cd6d28` shape (`contentAdmission: { task, sourceSubject? }`) as one scope with the
   fact's admitted purpose and its source subject. A saved `*` task reads as no scope (fail
   closed, as for new admissions without a task). A re-admission seeds its scope set from the
   same reader, so the restored scope is kept beside the new one. A fact with neither shape
   still falls back to its admitting delivery.
3. **Authored copies of content items (GPT).** `holdsRelayedContent()` also matches a
   `kind: "content"` item in any task memory, so a part received without a statement cannot
   be sent back as authored prose. UNS-1 now says: a part the sender presents as its own MUST
   NOT have the same digest as a whole content part the agent holds; this catches an exact copy
   and does not detect an excerpt, a paraphrase or a re-encoding.
4. **Terms at the current time (GPT).** The rechecks after the waits re-evaluate each bound
   statement's distribution terms at the current time, through a new
   `OutboundGate.distributionTerms()` that uses the same inputs as the gate's data-terms check
   (gate name, recipient-role resolver, release purpose, actual recipient, retention days).
   The recheck before the gate skips this, so the gate's own data-terms verdict still appears
   in the trace. UNS-1 now says that fitness and terms are rechecked after every wait, and that
   no release decision, approval use or carriage may happen before the last recheck passes.
5. **Lows.**
   - Any matching scope may supply the source subject. If the first scope's subject fails the
     source rule, each other matching scope with a different subject is tried, and the first
     that passes is used for the source and derivation checks.
   - A proposal's `body.terms.purpose` is **not** compared with the release purpose. The first
     version of this commit did compare them, and it broke `mortgage-over-ask` (see "Build
     fix" below). `declaredPurpose()` reads only the body's own `purpose`.
   - The pod reference grant comparison and the joint-outcome failure report now use the
     binding's `releasePurpose()` result instead of the old intent-then-conversation chain.
     Where the purposes conflict, the release is refused either way.
   - A3 now has a test: an invoke plan message whose body purpose differs from its intent
     purpose is stopped by the outbound gate with `purpose-not-permitted`, and the same message
     with matching purposes is released.

Design choices made fail-closed: the legacy `*` task gives no scope; the terms recheck refuses
when the terms are indeterminate as well as when they fail; a late refusal never announces.

### Mutations

Each new barrier was mutated once; the named test was run with `--maxWorkers=1`.

| Mutation | Result |
| --- | --- |
| C1 announce relayed content before the last flush again | killed (approved final-flush expiry) |
| C1b drop the task-budget undo | killed (same test) |
| C2 drop the single-scope reader | killed (host and delivered legacy restores) |
| C3 drop the content-item lookup in the authored-copy check | killed |
| C4 drop the terms refusal in the recheck | killed (terms lapse during recipient verification) |
| C5 try only the first matching scope | killed (any-scope source authority) |
| C6 drop the outbound gate's purpose refusal (A3) | killed (plan message purpose conflict) |
| C7 ignore `body.terms.purpose` | withdrawn with that change (see "Build fix") |
| C8 drop the record audit's reset on `message-release-aborted` | killed (synthetic ledger in `test/record-audit.test.ts`) |

### Tests

New cases in `test/outbound-content-binding.test.ts` (31 in total): expiry during the final
flush of an approved release (approval not consumed, no `go`, no transport event with the
packet, task budget unchanged, audit ok); terms that lapse while the recipient is verified;
a host admission restored from the single-scope shape, then re-admitted in another
conversation; a saved `*` task; a delivered admission restored with its source subject; an
authored reply copying a content part held without a statement; any-scope source authority;
the gate's purpose refusal for a plan message; and `declaredPurpose()` ignoring proposed
terms. New case in
`test/record-audit.test.ts`: an aborted release does not judge a later one.

- `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`, `pnpm run -s typecheck`: pass.
- `node scripts/check-no-trace-change.mjs`: traces, outlines and manifest rows preserved.
- Single-worker vitest: outbound-content-binding 31/31 (also with `AWP_STORE_RDF=1`),
  prose-reply 48/48, conformance-matrix 16/16, record-audit 7/7, content-parts 4/4,
  content 44/44, approval-release 9/9, email 36/36, solid-by-reference 25/25,
  implementation-statement 19/19, loadable-stores 23/23, mortgage-suite-scenarios 9/9.
- Biome at error level on the changed files: exit 0. `node scripts/check-agent-layers.mjs`: pass.

### Still open

- Fable finding 1: scopes a peer's delivery adds under a shared gate task id are not told
  apart from the principal's own admissions.
- Source authority and organisation status are still looked up once per release, not after
  the waits; fitness and terms are the synchronous rechecks.
- A late refusal does not restore the `_purpose` domain value for pointer releases or other
  state outside the staged release (for content releases no such value is set).
- The scope list has no upper bound.

### Build fix

Commit `2655c0ca4` broke `node scripts/generate-traces.mjs` (part of `pnpm run build`):
`mortgage-over-ask` stopped at `terms-arrive`. The cause was the proposal-terms purpose
check, not the announce reorder. North Bank's counter-proposal is sent under its own
`credit-assessment` purpose, and its signed terms name `mortgage-application`, the purpose of
the agreement being negotiated. The gate refused that as a purpose conflict, so no proposal
reached Sam's agent. A proposal's terms purpose is a negotiated term rather than the purpose
of the proposer's own release, so equality cannot be required without changing that
scenario. The check is withdrawn. Comparing the terms purpose with the agreed purpose is part
of Fable finding 5's follow-up (whether a message under an agreement may declare a purpose
other than the agreed one), which still needs a decision.

`test/traces.test.ts` ("reference traces follow their committed outlines", which runs
`mortgage-over-ask` through `runReference`) catches this path. It was not in the brief's test
list and I did not run it, and `check-no-trace-change.mjs` replays only `mortgage-core` and
`pay-an-invoice`. It now passes, as do `generate-traces.mjs` (its rewritten traces differed
only in the commit, the authorship marker and the index, and were restored) and
`run-scenarios.mjs --scenario=mortgage-main`.

## Review fix (60-35d)

The final flush for a relayed message mirrors the `message-out` write-ahead row. The runtime
then rechecks the bindings before committing the conversation transition, purpose and offer,
payment reservation, task budget, identifiers, proof, transfer and notification duties. The
outbound `go`, approval use and carriage follow the recheck. If the flush stays unavailable
or the recheck refuses the release, the runtime appends `message-release-aborted` and leaves
the staged release unpublished. Releases without relayed content retain their original order.

The final relayed flush tries recovery before recording an outbound `ask-more`. A successful
retry preserves the authorisation-to-release correlation, and the runtime audit judges the
released action inside its mandate. A subject-bearing approved release test covers expiry,
an unavailable mirror and a rejected flush. A second test covers successful recovery and
checks the committed transfer, purpose and proof alongside the audit result.

### Mutations

Each mutation ran once against its focused regression test with `--maxWorkers=1` and a 2 GB
heap.

| Mutation | Result |
| --- | --- |
| Stage proof, transfer and other release effects before the final flush | Killed by the expiry test |
| Proceed after the final flush reports an unavailable record | Killed by the unavailable mirror test |
| Skip the binding recheck after a successful final flush | Killed by the expiry test |
| Record `ask-more` before attempting recovery | Killed by the record audit test |
| Write the purpose before the final flush | Killed by the expiry test |
| Advance the conversation before the final flush | Killed by the expiry test |
| Propagate a rejected mirror flush | Killed by the rejected flush test |

### Verification

- `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`, package typecheck,
  package lint (with warnings), and `node scripts/check-agent-layers.mjs` passed.
- `node scripts/check-no-trace-change.mjs` verified the traces, outlines and manifest rows
  for `mortgage-core` and `pay-an-invoice`. Trace generation exited zero with a 3 GB heap.
  The generated trace paths were restored with a temporary Git index because the worktree
  index is read-only. The trace and manifest paths are clean.
- All 164 Vitest tests passed, running one file at a time with `--maxWorkers=1` and a 2 GB
  heap. Suite totals were outbound-content-binding 34/34, record-audit 7/7, traces 16/16,
  prose-reply 48/48, conformance-matrix 16/16, approval-release 9/9, solid-by-reference
  25/25, and mortgage-suite-scenarios 9/9.

## Carriage flush (60-35e)

Relayed releases still flush the `message-out` write-ahead row and recheck the binding
before staging release effects. A second flush mirrors the signing evidence, any
`payment-reserved` row and all `item-released` rows before the outbound `go` or carriage.
The runtime retries the flush after mirror recovery and rechecks the binding when the wait
ends. Conversation state, proof retention, approval use and carriage follow both barriers.

If the second flush stays unavailable, the runtime restores the payment totals and order
state, removes the staged transfers and records `payment-reservation-released`,
`item-release-aborted` and `message-release-aborted` as applicable. The next successful
flush sends the staged records and their compensations to the principal's pod.

The paid-release regression uses a signed agreement and a principal-owned pod. It makes the
pod unavailable immediately after the write-ahead flush. The outage case verifies that the
conversation stays open, the reservation and transfer are rolled back, and the principal can
read all original and compensating rows after recovery. The retry case checks that carriage
happens once and that the principal's mirror already holds the staged rows at handoff.
With the second flush removed, both cases failed. The second flush was restored.

- Compilation with `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`,
  package typecheck, lint (with warnings) and the root agent-layer guard passed.
- The no-trace-change check passed for `mortgage-core` and `pay-an-invoice`. Trace generation
  exited zero with a 3 GB heap. Only `traces/` and `scenario-runs.json` were restored using a
  temporary Git index for the read-only worktree index. Git reports clean trace, outline and
  manifest paths.
- All 202 Vitest tests passed, one file at a time with `--maxWorkers=1` and a 2 GB heap.
  The suite totals were outbound-content-binding 36/36, record-audit 7/7, traces 16/16,
  prose-reply 48/48, conformance-matrix 16/16, approval-release 9/9, solid-by-reference
  25/25, mortgage-suite-scenarios 9/9, pod-mirror 3/3 and payment-mandate-reload 33/33.

