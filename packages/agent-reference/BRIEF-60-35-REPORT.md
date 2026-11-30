<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-35) -->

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
