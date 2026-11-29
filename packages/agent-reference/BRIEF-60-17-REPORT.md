<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-17) -->

# Brief 60-17 report

`AgentRuntime.sendMessage` accepts `ReplyPlan` for an admitted invocation, an
agreement request, or the active replacement challenge. The runtime binds the
reply to the admission digest and builds the delivery and its `text/plain` part.
The shared executor checks the action. The shared emitter checks the recipient,
evidence, disclosure and terms, and signs the delivery. Its statement-binding
exemption is limited to the runtime-built part. A plain invocation completes,
and an agreement stays open. The operation must opt in and set a UTF-8 byte
limit. The conversation idle limit and any replacement deadline are checked
before release.

When the context rule asks, the gate shows the prose and retains the exact
document. Signed approval releases the same document once, including after
restart. Compact JWS carriage and disclosure conditions survive that hold.
The receiving gate records the prose as unaccepted content from the sender.
The structured output contains the part's reference.

## Files changed

| File | Change |
| --- | --- |
| [src/runtime/operations.ts](src/runtime/operations.ts), [src/index.ts](src/index.ts) | Public reply and follow-up plan types |
| [src/profile/content.ts](src/profile/content.ts) | Per-operation prose opt-in |
| [src/runtime/agent.ts](src/runtime/agent.ts) | Admission digest, request resolution, executor integration, document hold and release |
| [test/prose-reply.test.ts](test/prose-reply.test.ts) | Runtime, wire, recovery, refusal and type tests |
| [README.md](README.md) | Host API and release behavior |
| [01-core.md](../../docs/specs/agent/01-core.md), [04-unstructured-content.md](../../docs/specs/agent/04-unstructured-content.md) | CORE-M-11, UNS-13a and the UNS-1 note |

## Verification

All commands used Node 24.22.3. The first test run was made before the runtime
changes. A second run of the final 39 cases against the original source in an
isolated copy confirmed **38 failures and one pass**. The already-passing case
was the unbound content part on `startInvocation`. The failures covered
admission and replay, invocation and agreement replies, challenge windows,
exact approval and restart, compact carriage, transmission conditions, receiver
classification, intent and content bounds, principal stop, recipient
registration, hostile text, evidence and budgets. Most failed at the missing
admission digest.

- `pnpm exec vitest run --maxWorkers=1 test/prose-reply.test.ts test/runtime-packets.test.ts test/principal-stop.test.ts test/challenge-approval.test.ts test/labels.test.ts test/fixtures-jsonld.test.ts` passed all **82 tests** across six files.
- `AWP_STORE_RDF=1 pnpm exec vitest run --maxWorkers=1 test/prose-reply.test.ts` passed all **39 tests** with snapshot round-trip assertions.
- `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs` and `npx tsc -p tsconfig.json --noEmit` passed. The latter checks the `ReplyPlan` excess-property tests.
- `node scripts/export-schemas.mjs --check` passed.
- `node scripts/check-no-trace-change.mjs` passed. It checked both scenario runs from a temporary copy and preserved the committed traces, outlines and manifest rows.
- `pnpm exec biome check --diagnostic-level=error` on all changed paths and `git diff --check` passed. Biome checks the TypeScript files and ignores Markdown under the repository configuration.

## Design findings and proposed tracker beads

- **Combine action and document approvals for prose.** `authorise` presents the
  action-level ask before `emit` has a document. The context approval has a
  separate release intent and digest. An action-level approval alone cannot
  authorize a prose release in this lane. The runtime returns
  `approval-required` with no parked action when the pre-action gate asks.
  Follow-up acceptance is one gate-built ask showing the exact document and
  satisfying both approval checks.
- **Decide what to do with an expired held document.** A short-lived inbound
  request can expire while its conversation remains answerable, even after
  replay-cache eviction. The held outbound document has its own signed
  validity window. If that window passes, approval returns `expired`.
  Follow-up acceptance is a defined recovery that preserves exact-document
  approval and receiver validity checks.
- **Teach scenario scripts to propose replies.** The closed scenario
  `message` step accepts only `invoke`, `deliver`, `receipt` and `accept`,
  and requires a body. A follow-up can extend that schema and add the
  `repair-request` demonstration together. This lane has no scenario fixture,
  vocabulary, SHACL or generated source changes.
- **Assess CORE-M-11 coverage for existing structured sends.** The clause is
  broader than this implementation. The prose executor enforces the binding.
  A follow-up can audit structured callers and migrate those that omit
  `inReplyTo`.

The clear-context test uses a fixture snapshot with an explicit permission for
each context item. The ordinary inbound invocation enters task context with
default terms, so the restricted-context tests exercise a real approval hold.

The live loopback cases in `test/direct-http-sockets.test.ts` remain with the
lead because of sandbox `listen EPERM`. They cover guarded HTTP and identity
encoding, the real 307, retries after reset, truncation and timeout, oversize
responses, the four framing and read-deadline cases, and the idle socket burst.
No tests in the requested run were skipped.

## Review fixes (60-17-b)

| Finding | Change | Verification |
| --- | --- | --- |
| M1 | Added conformance evidence for CORE-M-11, UNS-13a and the authorship note under UNS-1. The unstructured-content matrix covers these two clauses. | `test/conformance-matrix.test.ts` checks the rows against the Markdown and validates their evidence paths. The core row was missing at `4523add37`. |
| L1 | Moved CORE-M-11 after CORE-M-10 and scoped it to prose, including replies to a reopened request. The row is marked `partly` pending structured delivery binding (sst-ans.119) and published trace evidence. | The matrix checks the clause ID. The prose tests exercise plain, agreement and replacement deliveries, and the structured setup still exercises the existing delivery path. |
| L2 | The shared action gate stops prose that requires action-level approval with `approval-required` and an explanation. Exact-document disclosure approval remains available. Combined approval is tracked in sst-ans.116. | Tests verify zero asks across two proposals, refusal of an unsolicited action approval, and delivery refusal without a second ask when a new mandate takes effect during a disclosure hold. |
| L3 | Ported the review probes for ID reuse after eviction, replies to our own outbound invocation, and the signed RDF round trip for CRLF, control characters, combining marks and astral characters. Added refusal tests for access parameters with an access pod, compact carriage under Data Integrity, and the anonymous-initiator guard using a restored snapshot. | All six cases passed on the original engine and on the fixed engine. The snapshot reaches the anonymous guard directly because ordinary public-read carriage cannot establish an answerable peer request for the initiator. |
| L4 | Proposal and release share the safe-integer, UTF-8 and 32,768-byte checks, including the compact string limit where applicable. Release reads the installed profile again after approval. | A held reply is refused after restart with a fractional configured limit. The original engine released it. The existing proposal test covers the 32,768-byte ceiling. |
| L5 | Refusal records use the available request ID. For a closed conversation with no link in the cached message, the runtime uses the continuation intent or omits the field if the intent is missing. | Both restored-snapshot cases previously recorded `inReplyTo: ""`. They now verify the actual request ID and the absence of the field, respectively. |

In an isolated copy with the original runtime and final prose tests, five of 48
tests failed. Those were the two action-approval cases in L2, the restart byte
check in L4 and both refusal-record cases in L5. The original conformance test
separately failed on the missing CORE-M-11 row.

The seven requested Vitest files passed all **107 tests** with `--maxWorkers=1`.
Package compilation with `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`
and the no-emit TypeScript check passed. The schema export check passed.
`node scripts/check-no-trace-change.mjs` passed after compilation and the worktree
has no diff in the committed traces, outlines or `scenario-runs.json`. Biome and
`git diff --check` passed.
