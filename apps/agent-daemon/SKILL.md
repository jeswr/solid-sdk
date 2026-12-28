---
name: agent-daemon
description: Use when working on the host-neutral daemon composition, scheduler, control watcher, awp CLI, task instrumentation, offline statistics or launchd installer in @jeswr/app-agent-daemon.
---
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->

# @jeswr/app-agent-daemon

A-012 implements the host-neutral daemon and CLI. Read agent DESIGN §2 / §6 / §9.1 and
README.md before changing behavior. Root exports the runtime, pod workspace,
local state, process lease, CLI composition and installer. `./testing` contains
only ephemeral synthetic state and an SDK memory StorageClient with a fetch adapter.

`bin/awp.mjs` calls `runAwp` (`src/awp.ts`). With no preload host it uses `createBuiltinHost`,
composed from what `awp setup` saved (`src/settings.ts`). Throw `AwpError` for a message meant for
the person at the terminal; every other error is reported in general terms. Secrets go only to
`CredentialStore`, never to `AgentSettings`, argv, logs or the pod. The built-in host ships no
accounts, so its model gets no tool for proposing actions; keep `modelFetch` a test-only option.
`test/setup-css.test.ts` runs setup and the agent against a real Community Solid Server.

Inject a Solid `storage: StorageClient` into `PodWorkspace`; `composeDaemon` shares the
single root-entry `createPodClient({ fetch: auth.fetch, storage })` result with
notifications. Workspace operations use that client. Retain the scoped `io` seam
for the legacy importer. Use `createMemoryPod(root?).storage` for offline workspace
tests; its fetch adapter, request records and resource snapshots share the SDK state.
The constructor refuses non-Solid clients. Workspace and memory fetch-adapter creates
use `createAt` from `@jeswr/storage-client/helpers` so URL encoding mismatches fail
before creation. Use canonical encoded child names (`x%3Ay.ttl`, not `x:y.ttl` or
`x%3ay.ttl`). `proposalLocation` accepts only IDs passing the shared `isExactChildUrl`
predicate as direct `.ttl` children of `proposals/`; all other IDs use a deterministic
digest location. Before outbox projection, repair and persist cached legacy IDs through
the same rule without invoking the Proposer again, only when neither ledger evidence
(model-call or proposal records) nor a legacy-URL resource shows an earlier projection.
Otherwise keep the legacy ID end to end; an unpublished one fails closed for manual
migration. Never project one proposal under two IDs.
Replay/retry only remapped name-taken 412s; real 409s fail. Container
creation conflicts require a confirming HEAD before provisioning continues.
The memory adapter forwards the SDK memory backend's exact name-taken 412 directly;
kind collisions retain 409.

Use pod-auth/node client-credentials DPoP fetch for pod access. Keep the trusted
host composition explicit. No credentials, provider implementations or account
permissions may be inferred from model output or unverified pod statements.
Executor controls/approvals/mandates must verify owner proofs; structural parsing
never grants authority. Channel send imports remain executor-only.
Wire local.halted and local.assertNotHalted into the executor's asynchronous gate and
synchronous dispatch fence. CLI resume uses the same verified control adapter and
removes HALT only after a fresh signed owner Resume; never parse a control as authority.
Verify controls with `lapsedLimits`, and map daemon accounts to owner records with the executor's
`accountRecord`: the daemon asks `executor.accountAccess` before listing, triaging or drafting.
The Resume must be signed after the local stop: compare its browser timestamp strictly
with the later of HALT's recorded `halted <ISO time>` and its modification time, check
authorisation again under halt.lock, keep a HALT with no readable time, and reject
future statements. HALT stops new dispatches once visible; it is not atomic with an
in-flight send in another process (do not claim otherwise).
Clock skew between devices can delay or refuse resume; refusal is the safe direction.
Halt atomically writes mode-0600 HALT without a lock. Only Resume takes halt.lock;
both local fences treat that lock as stopped during removal. Preserve a racing Halt
by checking the removed identity and rechecking after unlink. A crashed Resume lock
requires operator recovery after establishing quiescence; it must never block Halt.

Keep owner-only ACLs before content, bounded ingestion, per-account cursor commits
after persistence, deterministic-first Reader extraction, and Proposer eligibility
restricted to owner flags or admitted messages. Supply the gate label to both models.
Proposals remain proposed and
inside proposals/; conflicting rewrites fail. The model never writes audit.

Every host supplies an inbound gate. Use `createInboundGate` for a durable
`<stateDirectory>/gate/` runtime under the process lease. Open after acquiring
the lease and close after executor drain. Batch-check all parsed messages before
the importer can write an ACL. A failed startup/check prevents inbox writes,
model calls and cursor advancement. Store verdicts locally and keep pod inbox
identity unverified. Plain observations may be triaged and require an owner flag
for Proposer access. Preserve the independent executor mandate and keep the
reference mandate deny-all through Phase 2.

Compose `DaemonOptions.memory` with `createRuntimeMemory`, the leased gate's
`facts` method, scoped `createAgentMemory` recall and a trusted purpose IRI. The
daemon installs the Proposer's `memoryRecall` callback. Model text is a literal
substring filter after authorization. Keep complete provenance, count
superseded and other-purpose facts without exposing their content, and bound
the final JSON. Provision memory and pending containers under the workspace's
owner-only ACL. The reference task, reliance policy, source rules and handlers
come from trusted host configuration. Preserve the gate's own persistent state
across restarts. Use `createTestMemory` for fixtures that have no owner mandate.

A refused or forgotten memory stays refused: pass `createRefusedMemories(...).load` as
`loadRefused` and its result to `settle`, and never drop an entry or answer an error with an empty set. Wrap a
gateway that costs money in `limitedGateway`; it counts on disk before each run. Text from
the pod (such as the Type Index's addresses) goes in `ConversationInput.places`, never in
`instructions`.

`awp gate init --owner-dir <dir>` confirms creation and keeps the owner key in
separate custody. `awp gate pin <card.json>` checks both declared thumbprints and
requires an out-of-band comparison through the operator. Only the operator
can add peers. `awp gate status` displays pins, ledger integrity, counts and
interrupted digests without message content or signing material.

<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-80c) -->
<!-- AUTHORED-BY Codex GPT-6 (Review round 5) -->
Trust registers (`src/trust-registers.ts`): `awp gate root`, `register`, `block` and their
removals (`unroot`, `unregister`, `unblock`) write the private `trust-registers.json` only
after out-of-band confirmation of a review that still matches under the lock. Keep every
check in the runtime key seam (`gates.webId`), which runs after carriage decoding on every
binding; never pre-parse wire units in the daemon. Blocks cover the identities bound to the
signing key and the declared ones. A pinned key never triggers a lookup; an unpinned key never
speaks for a pinned identity or the gate, and a register-listed party signs as itself. Ask
only registers configured for the message's declared purpose; verify answers only with the
reference `verifyFederationChain`, at response time, and fail a route through an unconfigured
register before reading scope. Unreachable or not current gives `lookup-failed`, a statement
that does not verify gives `evidence-invalid`, and neither ever falls through. Bind every acceptance to its receive scope (AsyncLocalStorage); cache signed
statements, not decisions; budget lookups before any fetch. Record lookups content-free:
digests for declared identities, configured block and register IRIs only, and accepted
lookups only when the runtime verified with that key. After each admitting receive, check the
envelope's verified sender (the one verification over the compact bytes the seam saw, never a
credential's) and declared party against the own list; while any block exists, refuse a signed
admission without that single envelope verification, which includes every signed document;
with no block, keep a pin basis when the document's own verification is the sole valid
one attributed to its sender and uses that sender's pinned key. Compact credentials from
other actors leave the document basis independent, and ambiguous or unpinned attribution
leaves no basis.
Record the admission basis (`trust-admission`) under the receive's admission receipt; reuse a
saved admission, or recall its facts, only while the basis for its own receipt is retained in
the ledger and still holds (pin thumbprint and identities, or register IRI, scope and root keys
with the actor still unpinned), never without one.
Register answers authenticate senders only; never grant source authority from them, because the
effective reliance purpose is not visible to the daemon. Budget fetches, not cache hits: charge
a party's count only for the fetch matching the register and key thumbprint that verified
the message. Every fetch spends the window total. A failed fetch belongs to the key that
missed. A "no entry" answer drops that register's chains for the party and purpose.
All lookup state stays in ES private
fields: the reference runtime walks the gate context for known identifiers.

Maintain 30-second authority reconciliation independent of ingest and 60-second
heartbeat writes. Every detected approval/control availability change must invoke
the executor's invalidation hooks synchronously, including removals and resync.
Hold the exclusive process lease through watcher cleanup and executor drain.
Never reclaim a crashed lease by age. No default inbound server; only explicit
credential login may open its PKCE loopback listener.

<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
A-042 adds the separate, opt-in cloud entrypoint `bin/awp-cloud.mjs`. Read the
README cloud contract and `deploy/gitops/README.md` before editing it. Only a
trusted image-baked preload may configure its A2A receiver. Keep dev-only settings,
bounded ingress, explicit cloud binding allowlist, UID 65532 owner-only Files
storage, Key Vault/UAMI secret references, and complete shutdown drain. The normal
CLI still has no inbound server. The A2A protocol remains a trusted host seam.
The GitOps files are an undeployed handoff; never deploy or enable without Jesse's go.

<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-80d) -->
Brief 60-80d adds `createCarriageReplies(gate)` (in `src/cloud-receivers.ts`), the reply
intake for the channels A2A and MCP send halves, and the `a2a-result`/`mcp-result`
gate carriage with `replyTo`. Keep TR-8: never derive a verdict from HTTP status, task
state or `isError`, and never pass unsigned content to the gate as a reply. Keep TR-4:
`replyTo` must reach the runtime as `directHttp.replyTo`, so a reply correlates with the
sent outbox message and its conversation. MCP intake uses the grant's `sent.resource`,
never the endpoint, and refuses without it. Daemon code must not import send subpaths;
operators compose them in the trusted preload. Only `test/carriage-send-e2e.test.ts` may
import `a2a/send` and `mcp/send` (a narrow layer-lint exception) for the end-to-end test. `mcp-http` is the cloud ID for remote MCP;
`mcp` stays local-only.

Installer confirmation precedes all filesystem writes. Refuse existing plist files
and symlinks; never load launchd automatically. Logs exclude bodies and secret or
provider exception text, and redact paths and WebIDs. No runtime 1Password calls.

Follow ADR-001 D4: Node >=24, ESM, workspace dependencies, strict TypeScript, Biome
and Vitest. Never use live providers or real credentials in tests. Preserve the
loopback-only memory CSS fixture with synthetic identities and real WAC checks.
Run app lint/build/typecheck/tests and the repository gate before the last commit.

<!-- AUTHORED-BY Codex GPT-6 -->
A-045 adds TaskRecorder and offline awp stats exports to the implemented daemon.
Preserve body-free projection, trusted task context, read-only stats and scrubbed
CLI failures. Keep task context runtime-owned; model output never chooses it.
Stats verify retained evidence, report pruning and unassigned entries, and never
authenticate, append, rotate, prune or contact a provider. `--ledger` works without
a configured host; default stats use only the host's existing local ledger.
The normal daemon derives stable task labels before model invocation from account,
import location and raw digest, and stamps TaskContext on successful/failed model
calls and proposal evidence. Preserve replay identities independently of model output.
Unassigned legacy counters remain visible separately in JSON and CSV statistics.

CON-A2 adds createConnectorsJob and `awp connectors`. The job is opt-in: composeDaemon
creates it only for `connectors: { enabled: true }`, which `awp run|once --connectors`
requests from the lazy composition; embedded hosts inject it explicitly. Keep settings at
owner-only integrations/connections.json, state at the existing connector state.json, and
the pendingVaultTokenSource stub throwing NoVaultError (skip: no needs-reauth, no shared
settings change) until sst-3erb supplies the trusted vault port. Connector failures never
fault the daemon: once mode runs the pass after ingest and runOutboxOnce, bounded by the
job's run limit (default 15 min) and wrapped in try/catch; run mode polls with its own 30 s→30 min back-off and fixed log messages.
Poll settings with conditional GETs over long-lived stores (ACL once per store), keep
listing read-only, and abort and drain the job before executor drain and lease release on
both local/launchd and cloud hosts. CLI health lists project opaque ids and
classifications only (including invalid-config), and logs use fixed messages. Never infer
transports, OAuth config or credentials from connection JSON. Re-enable is the owner's
durable `enabledAt`. See the README's scheduler job section and pod-connectors' scheduler
contract.

<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-80b) -->
Gate recovery invariants. Write the attempt record before any verdict or release
receipt can be published. Write `suite-gate-authorized` only after the proof files
are synced; recovery finalizes a positive result only from that record plus complete
proofs, and withdraws every other staged proof on disk before recording
`indeterminate`. Proof positivity never depends on ledger records, so pruning cannot
revive a withdrawn proof. A sync failure after the fence removal is a
`GateCommitFault`: the gate stops answering and restart recovers. So is a failed
cleanup once the fence removal was attempted. After any decision write faults, append
nothing more to the gate ledger in that process. Never swallow a directory sync error on
the verdict path. Startup repairs a torn RDF segment only after verifying the retained
chain against the saved sequence and hash, installs exactly the rows through the saved
head, and never repairs a legacy JSONL segment. A start that stops on `Gate decision does not match its attempt` is for
the operator: `awp gate resolve-mismatch` records only an indeterminate attempt when every
unfinished result names the same operation (outbound records need a replay key). A start
that stops on `Malformed gate decision attempt` has no command: restore the gate directory
from backup (`awp gate status` reports it as `malformedAttempt` and exits 1). The gate
summary reads only the signed payload; a summary failure is a recorded `malformed`
refusal. The daemon checks private copies of the release and the projected entry with
`executor.checkEntry`, so a preview, wire, binding or account the executor would not send is
refused before publication (CORE-OUT-7). Never give the daemon its own bindings, and never store the
entry in `project`: `enqueue` gets it after publication. The daemon throws when the entry's proposal differs from the released one in anything
but the preview and terms digest, and refuses a Proposer declaration that a pre-opened
gate cannot sign. Channel previews start with the destination the wire names
(`Where it is sent:`); entries queued under an older preview refuse, never send.

<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-80f) -->
Prose replies and memory writes. `OutboundMapping.reply` is the only way to send free
text, and it stays off (no composition supplies it) until sst-ans.293 lands
and the gate checks a draft against its binding's own limits before it signs. The gate, never the host, builds the content part, digest, deliver body and
intent, checks the raw text with `assertPreviewableText` and the worst-case preview length before signing, and rechecks
the peer pin in `verifyOwn`. The executor always requires an owner approval for a
payload with `authorship` or `content`. Keep the recipient bound to the conversation's pinned peer party and the
digest to the gate's own admitted verdict. A released prose payload must stay one
text/plain part bound by digest and named by the deliver output; the gate summary
carries its exact text. Staged `remember` proposals reach memory only through
`createRememberApprovals.settle`: an approval verified by the executor's approval
store for the exact terms digest, consumed before `approveRemember` runs, never reused
for another proposal. A verified denial wins in every state, is re-checked right before the write, and is
latched in the process so the record is never promoted after it. Settle under the lease,
never while stopped, with the stop fence checked per record before each write; a bad
record is quarantined, never a reason to fence outbound effects.
