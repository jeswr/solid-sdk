<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-80c) -->
# Brief 60-80c report: daemon trust-register resolution (sst-ans.29)

Scope: TF-3 to TF-7 and CORE-IN-4/6 for the daemon inbound gate. Package `apps/agent-daemon`
(security-critical). No engine (`packages/agent-reference`) change was made.

The sections up to "Follow-ups recommended" describe round 0. Later review rounds supersede
earlier descriptions where the design changed.

## Gap as confirmed on this checkout

`openRuntime` in `src/gate.ts` created `AgentRuntime` with the pinned `TrustStore` only and passed
`gates` only when admission was configured (`{ taskId, reliance }`), so no resolver, root,
register, delegation, register answer, lookup path or register ordering existed. An unpinned
sender was always refused `unknown-key`. The 17 new gate-path tests fail against the original
`gate.ts` (run with `git show HEAD:apps/agent-daemon/src/gate.ts` swapped in: 17 failed, 4 passed;
the 4 that pass exercise the new operator commands, the resolver unit and an impostor guard).

## Changes

New `src/trust-registers.ts`:

- Private configuration `trust-registers.json` beside the trust store (read with `readPrivate`, so
  mode 0600 and owner-only are enforced; written with `writePrivate`): `roots` (IRI plus
  thumbprint-checked Ed25519 keys), ordered `registers` (`id`, `root`, `purpose`, `claimTypes`,
  `maxHops`, default 3) and own-list `blocked` IRIs. Validated with zod plus `checkPinnedRecord`.
- `RegisterLookups`: before the reference runtime receives a compact-JWS message, reads the
  header `kid` and `from` as routing hints only. Order: own-list block (beats pins and registers),
  pinned key (no lookup, the runtime verifies as before), no registers configured (no lookup),
  an unpinned key naming a pinned identity or the gate (no lookup; the runtime refuses
  `unknown-key`), then registers in the configured order through the host seam.
- Verification reuses the reference `verifyFederationChain` (signatures from the operator's root
  key down, `iat`/`exp`, hop order, `metadata_policy` scope for `purpose` and `claimTypes`, and
  that the answer lists the sender's `kid`). The daemon adds only: a chain length bound from
  `maxHops`, a size bound, and that the root's delegation names the configured register.
- Outcomes (TF-7): no entry moves to the next register; unreachable, timed out (10 s default,
  `AbortSignal` passed), missing fetcher or any verification failure gives `unresolved`
  `lookup-failed` and stops (a later register is never asked); out of scope gives
  `source-not-authoritative`; nobody lists the party gives `source-unknown`; blocked gives
  `source-not-authoritative`. Only `accepted` lets the message reach the runtime with a key.
- The accepted key reaches the runtime only through the existing `gates.webId.resolve` seam, and
  only for the receive whose lookup accepted it. Accepted answers are cached until they expire,
  refusals for 60 s, at most 256 entries.
- `RegisterTrustResolver extends TrustResolver` (as `PresentedFederationResolver` does), passed as
  `gates.resolver`: blocks first; source questions use the trust store's rules, then a current
  register lookup only for the claim kinds the operator accepted that register for (CORE-IN-5);
  recipient questions accept pinned parties and parties with a current register answer, never for
  a registered role. (Round 1: a register answer now accepts a recipient only within its receive
  and only for operations the operator lists.)
- All lookup state is in ES private fields: the reference runtime walks the gate context
  (`knownIdentifiers`) and a cyclic or IRI-bearing enumerable field broke admission (found by test).

`src/gate.ts` (confined to options, `openRuntime`, `openStoredGate`, status): `GateOptions` gains
`registerFetch` and `registerTimeoutMs`; `openRuntime` builds the lookups and always passes
`gates: { ...admission, resolver, webId }`; `openStoredGate` wraps the runtime given to
`createGate` (`registerRuntime`) so the lookup runs and is committed to the gate ledger as a
`trust-lookup` binding event before `receive`; `gateStatus` adds `trustLookups` (last 20, each
with the next `suite-gate-decision`: outcome, reason, message digest) and `trust` (roots with
thumbprints, registers, blocks). `createGate`, `check`, verdicts and recovery are untouched.

`src/gate-setup.ts`: `addTrustRoot`, `addTrustRegister`, `blockParty`. Each validates, prints the
review (thumbprints, scope, consultation position), requires confirmation, takes `trust.lock`,
re-reads and re-applies the change, refuses the gate identity, duplicates and unknown roots.
`src/cli.ts`: `awp gate root <root.json> | register <register.json> | block <party-iri>` (the
confirm callback takes the process lease, as `pin` does). Root exports added in `src/index.ts`.
README and SKILL updated.

## Tests

`test/trust-registers.test.ts` (21 tests, synthetic fictional identities and keys):

- register-only peer: integrity verified with the register-supplied key ("resolved identity
  document discovery"), reference inbound gate admits, lookup path recorded with decision and
  message digest, second message uses the kept answer (one fetch), status content-free;
- delegated sub-register within scope admits at the inbound gate; narrowed delegation refuses
  `source-not-authoritative`; delegation deeper than `maxHops` refuses `lookup-failed`;
- expired, wrongly signed, sender key missing, delegation to an unconfigured register, truncated
  chain, non-string statements: each `lookup-failed` with an `unverifiable` path step;
- unreachable register: `lookup-failed`, later register never asked; missing fetcher and timeout
  (signal aborted) also `lookup-failed`;
- own-list block beats a register entry (no fetch) and beats a pin;
- order: first register "no entry" then second accepts; first out of scope stops before second;
  none lists gives `source-unknown`;
- restart keeps configuration (file mode 0600) and recorded lookups; offline `readGateStatus`;
- pinned peer: admitted, no fetch, no lookup record;
- unpinned key claiming a pinned identity or the gate: refused, no fetch;
- operator commands refuse without confirmation and write nothing; invalid roots/registers/blocks
  rejected before confirmation; non-private or invalid register file refuses to open the gate;
  CLI `root`/`register`/`block`/`status` round trip;
- resolver: CORE-IN-5 claim-kind scoping, expiry, blocks, recipients (no registered role).

`test/exports.test.ts` updated for the three new root exports.

## Remaining limits

- **Engine gap (needs an engine change, not made):** the reference runtime's outbound
  `recipientBound` (`packages/agent-reference/src/runtime/agent.ts`, the `recipientBound` dep near
  line 1045, used by the outbound gate near `src/gates/outbound.ts` line 3061) accepts only actor
  keys in the pinned `TrustStore`. Every opening message kind (describe, propose, invoke) produces
  a protocol reply, so a register-only sender's step is rejected `not-authorised` at reply release
  after the inbound gate admitted it. The daemon verdict is therefore `refused not-authorised`
  (fail closed); the tests assert the inbound admit in the reference ledger plus this stop.
  Suggested engine change: let `recipientBound` also accept a recipient key bound by the gate
  context (for example a `webId.recipientKey(actor, party)` seam, or the verified sender key of the
  conversation being answered), then the daemon resolver's register acceptance completes the path.
- Register lookups run only for `awp-jws-compact/0.1` wire units (polling carriers). Direct-HTTP
  and A2A carriage deliveries keep pinned-only keys. (Superseded in round 1: checks run in the key seam on every carrier.)
- A transient `lookup-failed` verdict is stored like any refusal for that raw digest; the sender
  must resend new bytes after the register recovers.
- Register answers have no status field (OpenID Federation statements); withdrawal is the absence
  of a current statement.
- The suite's `register.entry` answered-register path (`TrustResolver.answeredRegisters`) is not
  used: it carries no keys and no signed delegation, so it cannot admit a peer known only through a
  register.
- `deriver-not-accepted`: the daemon has no derived-data path (no derivation rules, attested
  derivers or proof systems are configured in its gates), so no test applies.
- Outbound register lookups (asking a register before sending to an unknown recipient) are not
  wired; the outbound path is lane 60-80b's.
- Correction (round 1): installing the resolver does change one outbound result. An intent that
  carries a task, is not a reply to the verified sender, and goes to a party that is neither pinned
  nor accepted resolves `no-route`, which the reference outbound gate records as an
  `indeterminate` verdict with reason `lookup-failed` (not `no-route` or `source-unknown`). A
  blocked recipient fails `not-authorised`. Intents without a task and replies to the verified
  sender pass as before. Round 1 installs the resolver only when registers or blocks are
  configured, so a gate without them keeps its previous outbound behaviour.

## Follow-ups recommended

1. Engine bead: `recipientBound` seam for register-verified recipient keys (above).
2. Carriage deliveries: run the register lookup on the JWS extracted by the direct-HTTP and A2A
   bindings. (Done in round 1.)
3. Retryable indeterminate verdicts for `lookup-failed` (distinct from final refusals).

## Review round 1

Reviews: `reviews/60-80c-gpt-review-1.md` (4 high, 5 medium) and
`reviews/60-80c-claude-review-1.md` (2 high, 3 medium, 6 low). Both FAIL.

### Design change

Every trust check moved into the reference runtime's key seam (`gates.webId.resolve` for compact
JWS, `resolveDeclared` for signed documents). The runtime calls it after decoding the carriage
(polling, direct HTTP, A2A) and before signature verification, so blocks and lookups see the same
JWS the runtime verifies on every binding; the daemon no longer pre-parses wire units. Each
runtime receive runs in its own `AsyncLocalStorage` scope (`RegisterLookups.receive`); the seam
writes the lookup and any acceptance there, the resolver reads only that scope, and the wrapper
commits the scope's content-free records to the gate ledger after `receive`, before the gate's
decision record. The statement cache holds signed register answers (per register, party and
purpose), never decisions; every message verifies them again at the time the answer arrived. The
seam can only return `unknown-key` or `lookup-failed`; when the runtime refused for exactly that,
the gate decides with the lookup's own reason (`source-not-authoritative` for blocks and out of
scope, `source-unknown` for no route).

### Findings

| Finding | Status | Change | Test (fails first on round 0) |
| --- | --- | --- | --- |
| GPT H1 / Claude M1: party answer authenticates an unrelated actor | Fixed | A register-listed party must sign as itself: `onBehalfOf` absent or equal to the actor; the key is served as `{ subject: actor, party: actor }` | "never lends a party's register key to a sender that names another actor / acts for another party" |
| GPT H2 / Claude H1: party block misses a pinned actor | Fixed | `blockFor` covers the pinned key's subject and party plus the declared actor and party; also used by the resolver for sources and recipients | "refuses a pinned peer over polling once its party is blocked" |
| GPT H2 / Claude H2: blocks skipped for direct HTTP and A2A | Fixed | Blocks run in the key seam after carriage decoding | "refuses a pinned peer over direct-http / a2a once its actor / party is blocked" (6 cases with polling) |
| GPT H3: cached polling admission survives a new block after restart | Fixed | `trustedVerdicts` wraps the verdict store: a saved admission is reused only while its identities (rebuilt from the gate ledger's verification, `message-in` and accepted lookup records) are pinned or listed by a configured register and not blocked; otherwise the retry refuses `unknown-key` | "does not reuse an earlier admission after a new block, across a restart"; "does not reuse a register admission once its register is withdrawn or the party blocked" |
| GPT H4: register scope ignores the message's purpose | Fixed | Only registers configured for the purpose the message declares (invocation `purpose`, proposed terms' `purpose`) are asked; that purpose goes into `verifyFederationChain`; a message without a declared purpose is never looked up; source acceptance requires the scope's purpose | "uses a register answer only for the purpose the operator accepted it for" |
| GPT M1 / Claude L2: authority outlives its receive; single `#current` | Fixed | Per-receive scope; resolver answers only from it; no party-only cache | unit "keeps each receive's acceptance its own while another lookup is pending", "answers source questions only inside the receive"; gate "decides two queued checks each on its own lookup while the first fetch is pending" (passes on round 0 because the gate serializes; the unit tests fail first) |
| GPT M2 / Claude L1: raw unauthenticated fields in status | Fixed | Records carry `partyDigest`; `party` only from a verified answer; `block` and `register` are configured IRIs | "never records raw unauthenticated sender fields" (sentinel in status, offline status and the whole ledger file) |
| GPT M3a: verification time before the fetch | Fixed | Verified at the time the answer arrived | "verifies an answer at the time it arrived" |
| GPT M3b / Claude L3: wrong-register route classified out of scope | Fixed | `path[1]` is checked whenever present, before the reason | it.each "refuses a verified route through an unconfigured register that is out of scope as lookup-failed" |
| GPT M4: control characters, hop limit display | Fixed | `iri` rejects spaces, control, format and separator characters before parsing; `blockParty` validates before review; review shows hop limit, answer lifetime, recipient operations and position | "rejects control characters in identifiers before anything is shown"; "shows the effective limits ..." |
| Claude L5: confirmed review can differ; no removal | Fixed | The change is re-applied under the lock and written only if its review equals the confirmed one (no lock held during the prompt, so a crashed prompt leaves no stale lock); `unroot` (refused while a register names the root), `unregister`, `unblock` commands and exports | "shows the effective limits and refuses a change the operator did not see"; "withdraws roots, registers and blocks with confirmation"; CLI round trip |
| Claude M2: unauthenticated messages drive register traffic; long TTL | Fixed | Sliding-window budget before any fetch or record (default 60 per minute overall, 6 per declared party; `registerLimits`); over budget refuses `lookup-failed` with no fetch and no record; per-register `maxAnswerSeconds` (default 3600) caps reuse whatever the signed expiry; default timeout 5 s; cache 256 answers | "budgets lookups per window and per party before any fetch or record"; "reuses an answer no longer than the operator's maximum" |
| Claude M3: recipient acceptance ignores purpose and task | Fixed | Register acceptance answers a recipient question only within its receive and only for the register's `operations` (none by default) | unit "accepts a register-listed recipient only for the operations the operator listed" |
| GPT M5: register-only admission ends in a daemon refusal | Partly fixed | An invocation that needs no reply is now admitted end to end (daemon verdict `admitted`). A step whose reply needs the sender's key still stops at the engine's pinned-only `recipientBound` (sst-ans.290, engine change not made) | positive tests assert `admitted` with fresh evidence per delivery; "answers a register-only sender, then stops the reply at the engine's pinned-key binding" keeps the inbound admit plus stop, two deliveries, each checked on its own records |
| Claude L6: vacuous assertion, helper reuses old evidence, gaps | Fixed | Impostor test asserts `unknown-key`; `expectAdmission` reads only the records its own check wrote and requires exactly one verification; added carriage, party block, foreign actor and budget tests. The old seam expiry branch no longer exists (lookup and key are one call) | as listed |
| Claude L4: outbound claim | Corrected, no test | README and this report state the exact behaviour (above); the resolver is installed only when registers or blocks are configured. No outbound test was added: the outbound release path belongs to PR #740 and this lane does not edit it | none |

### Remaining limits (round 1)

- The document path (`resolveDeclared`) gives the seam only a declared kid: pins and blocks apply,
  register lookups do not. The daemon accepts only `CONFIG_ED25519`.
- A saved admission whose ledger records are no longer present (pruned) is reused only while no
  block is configured.
- Blocked-message records share the lookup budget, so a flood of blocked messages can use up the
  window for register-only senders (pinned peers are unaffected).
- Engine follow-up sst-ans.290 (reply binding to a register-verified sender) is unchanged.

### Commands run

- `pnpm -w exec tsc -p apps/agent-daemon/tsconfig.json` and `... tsconfig.test.json`: pass.
- `pnpm -w exec biome check apps/agent-daemon`: 53 files, clean.
- `NODE_OPTIONS=--max-old-space-size=3072 pnpm -w exec vitest run --root apps/agent-daemon
  --maxWorkers=2 test/trust-registers.test.ts`: 44 passed. With the round 0 sources swapped in:
  28 failed, 16 passed.
- Same, full daemon suite: 21 files, 399 tests passed.

## Review round 2

Review: `reviews/60-80c-gpt-review-2.md` (FAIL). Coordinator items 1 to 9:

| Item | Status | Change | Test (fails first on round 1) |
| --- | --- | --- | --- |
| 1 [high] A register re-added under the same IRI revives admissions | Fixed | After each admission the gate records its basis in the gate ledger (`trust-admission`, digests only): key thumbprint, verified actor, declared party, pinned party, or register IRI plus a fingerprint of its scope (root, purpose, claim types, operations, hop limit, answer cap) and the root's key thumbprints. Reuse requires the basis to be present and unchanged. A missing basis now refuses even with no block, which also closes the pruned-ledger exception | "does not revive an admission when a withdrawn register returns under a root with a same IRI, new key / new IRI" |
| 2 H3 rest: saved basis drops `onBehalfOfClaim` | Fixed | The basis keeps the declared party and is checked against blocks like the fresh path | "refuses a saved and a fresh delivery once their declared party is blocked" |
| 3 H2 rest: signed documents skip a declared-party block | Fixed in the daemon, with a residual | After every admitting receive the gate reads the runtime's `verification` and `message-in` records for that message and checks the verified sender and declared party against the own list. A block refuses `source-not-authoritative` before the daemon imports the delivery or counts its facts. Residual: the reference runtime has already processed the message (its handler ran; any reply stays in the local outbox). Bead title: "agent-reference: pass the declared sender and party of a signed document to the gate key seam (resolveDeclared)" | "refuses a signed document whose declared party is blocked" |
| 4 H4 rest: the reliance purpose can differ from the envelope purpose | Fixed by withholding | The daemon cannot see the agreement purpose, so a register answer never makes a source an authority; register keys authenticate senders only. Bead title: "agent-reference: pass the effective reliance purpose to TrustResolver.resolveSource so register authority can be scoped to it" | "serves a register key only inside its receive and never grants source authority" |
| 5 Claude M2 rest: no whole-lookup deadline | Fixed | One deadline (`registerDeadlineMs`, default 8 s) bounds every register call of a lookup; each call waits at most the smaller of its timeout and the time left | "ends a slow lookup at one deadline across all register calls" |
| 6 [medium] An expired cached chain blocks a fresh lookup | Fixed | Reuse is capped at the verified chain's signed expiry; chains are cached per key (kid); a cached chain that no longer verifies gets one budgeted fresh fetch | "asks again once a cached chain's signed expiry passes, before the operator's cap"; "asks again for a rotated key without a restart" |
| 7 [medium] Quota lockout | Fixed | Only fetches are charged, after the cache check; cached evidence goes on to the runtime's signature check. Accepted lookups are recorded only when the runtime verified with that key; block records have their own window (`registerLimits.records`, default 120) | "budgets register fetches per window and per party, never a cached sender" (impostor keys use up the party budget, a forged message naming the cached key fails `bad-signature` without an accepted record, the genuine sender is still admitted) |
| 8 [medium] Register confirmation and root key changes | Fixed | The register review shows the delegating root's current thumbprints, so a root re-keyed under the same IRI changes the review compared under the lock | "refuses a register confirmed against a root key that changed meanwhile" |
| 9 [low] Offline and live status disagree | Fixed | `readGateStatus` counts through the same `trustedVerdicts` projection | asserted in the declared-party test |

The round 1 concurrency unit test now queries from receive B while receive A holds its
acceptance (it passes on round 1 as well).

Commands: `tsc` (src and tests) pass; `biome check apps/agent-daemon` clean (53 files);
`test/trust-registers.test.ts` 52 passed (10 failed and 42 passed with the round 1 sources
swapped in); full daemon suite (`--maxWorkers=2`) 21 files, 407 tests passed.

## Review round 3

Review: `reviews/60-80c-gpt-review-3.md` (FAIL). Coordinator items 1 to 4, each fixed the
simplest fail-closed way:

| Item | Status | Change | Test (fails first on round 2) |
| --- | --- | --- | --- |
| 1 [high] Signed-document block bypass via an intervening credential verification | Fixed, fail-closed | The key seam notes the digest of every compact message it sees in a receive. The envelope's verification is the single `verification` record over exactly those bytes; a credential's never stands in. While any block is configured, a signed admission without that single envelope verification is refused `source-not-authoritative`, recorded as `blocked` by the own list (or by the matching block on a claimed identity). That includes every signed document, because its seam sees only a kid. Added to the bead "agent-reference: pass the declared sender and party of a signed document to the gate key seam (resolveDeclared)": also carry the document envelope's verified attribution to the host so the daemon can lift this refusal | "applies a declared-party block past an intervening credential verification"; "refuses a signed admission whose envelope attribution is ambiguous while blocks exist"; "refuses every signed document while a block is configured, but not a compact message" |
| 2 Basis keyed by protocol IDs; pruned basis survives a warm index | Fixed | The basis is recorded under the receive's admission receipt (a fresh UUID the saved verdict carries), not the message identifiers. Reuse reads the retained ledger every time; a verdict without a receipt, or whose basis was pruned, refuses `unknown-key` | "reuses a saved admission only while its own receipt's basis is retained" (a later delivery reusing the IDs, then the first basis pruned); the declared-party test now asserts the written basis and a reused retry before the block, so it fails if no basis is written |
| 3 [medium] Quota masking by an impostor key | Fixed | A failed fetch is cached per party and key, and a current chain for the message's key is checked first. A fetch for a key the runtime has not verified for the party is unauthenticated and counts against the window's total only; refreshes for a verified key are charged to the party | "keeps a genuine cached key working after an impostor key's lookup times out"; "charges unverified keys to the window, verified refreshes to the party, never a cached sender" |
| 4 Deadline test allowed a fresh allowance per call | Fixed (test) | Two registers each answer after 100 ms against a 150 ms deadline: each call fits on its own, both do not. The test expects `lookup-failed` with the second register unreachable | "ends a slow lookup at one deadline across all register calls" (passes on round 2, which already shared one deadline; fails with a per-call allowance, checked by mutation) |

The ledger is read again on each saved-verdict reuse, so a gate start with many saved verdicts
reads it once per verdict.


Commands: `tsc` (src and tests) pass; `biome check apps/agent-daemon` clean (53 files);
`test/trust-registers.test.ts` 57 passed (7 failed and 50 passed with the round 2 sources
swapped in); full daemon suite (`--maxWorkers=2`) 21 files, 412 tests passed.

## Review round 4

Review: `reviews/60-80c-gpt-review-4.md` (FAIL). Coordinator items 1 to 5, each fail-closed:

| Item | Status | Change | Test (fails first on round 3) |
| --- | --- | --- | --- |
| 1 [medium] A newer "no entry" leaves an older chain usable | Fixed | A "no entry" answer removes every chain cached from that register for the party and purpose; transport failures stay per key | "drops a party's cached chains once the register answers that it has no entry" |
| 2 [medium] Signed-document facts lost on restart with unchanged trust | Fixed | With no block configured, a signed document whose one sender-attributed verification used that sender's pinned key records a pin basis (thumbprint, actor, pinned party, declared party). An ambiguous or unpinned attribution still records none | "records a pin basis for a signed document when no block is configured" (offline status still counts the admission) |
| 3 `facts()` trusts the in-memory receipt set | Fixed | `createGate` takes a basis check; the opened gate's `facts()` reads the retained ledger on each call and recalls a fact only while its receipt's basis is retained and holds | "stops recalling a live fact once its admission's basis is pruned" |
| 4 Register verdict survives a later pin of the actor | Fixed | A register basis is reused only while the actor is still unpinned (no pinned key with it as subject or party), matching the fresh path that never looks up a pinned actor | "does not reuse a register admission once the operator pins that actor under another key" |
| 5 Unverified message naming a known kid spends the party's refresh budget | Fixed | Every fetch spends the window's total and needs room in the party's count, but the party's count grows only after the runtime verified that receive's message with the fetched key | "charges a refresh that an unverified message triggers to the window, not the party"; the budget test is now "charges the party only for fetches its verified messages used, never a cached sender" |


Commands: `tsc` (src and tests) pass; `biome check apps/agent-daemon` clean (53 files);
`test/trust-registers.test.ts` 62 passed (6 failed and 56 passed with the round 3 sources
swapped in); full daemon suite (`--maxWorkers=2`) 21 files, 417 tests passed.

## Review round 5

<!-- AUTHORED-BY Codex GPT-6 -->

| Finding | Change | Regression test |
| --- | --- | --- |
| Signed-document pin basis suppressed by a compact credential from another actor | Track the document's pinned thumbprint at its key seam. With no blocks, record a pin basis when the document verification is the sole valid sender attribution and matches the sender's pin. Ambiguous or unpinned attribution leaves no basis. | "records a pinned document sender's basis alongside another actor's compact credential" |
| A party was charged for every register consulted in a receive that verified | Match the accepted key to the fetch by party, register and thumbprint. Every fetch still counts toward the window total. | "charges the party only for the register that supplied its verified key" |

Both regressions failed against round 4 (62 passes, 2 failures). All 64 trust-register
tests pass with the fixes. The signed-document integration test also checks that a fact
from an independently pinned credential issuer is available live and after reopening
the gate.

- Daemon typecheck and Biome passed (53 files checked by Biome).
- The full daemon run reported 377 passes and 42 failures across 21 files. The unchanged
  round 4 baseline reproduced all 42 failures with 375 passes. The sandbox denied
  loopback listeners and child-process launches, which affected the cloud and CSS tests,
  the D-2 demo, and the packaged CLI, production-dependency and plist checks.
