<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-35) -->
<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-35b) -->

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
