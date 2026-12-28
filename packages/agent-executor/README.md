<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol -->

# @jeswr/agent-executor

> Experimental, security-critical, private workspace package. No live provider adapters.

The deterministic action enforcement point (DESIGN §4.1, A-009 / sst-0al).
`createExecutor(options)` accepts trusted proposal/outbox, approval, mandate, policy,
control, clock, transmission-store, send-token and audit adapters, plus a registry of
channel **send halves**. It imports no model SDK or channel ingest implementation.

`transmit(proposalId)` runs the nine-step gate: local/verified halt, exact rendered-wire
integrity, expiry, current verified mandate and policy, exact verified approval when
required, committed limits, durable idempotency, provider outcome and conversation event.
Actor-writable proposal state never grants permission or controls idempotency. Dry-run
is the default; both the executor and binding must explicitly enable effects.
Dry runs record a `ready(dry-run)` evaluation and leave the proposal queued. They do not
call the send binding, reserve a commitment or consume a provider attempt.

`createOutboxProjector` and `createExecutor` require the same pure, trusted
`summarize(renderable)` callback. The projector checks the release's preview against
that summary and renders the channel wire. It refuses a binding with no `send.preview`
function as `unsupported-binding` before the gate is asked to sign. `composeApprovalPreview` places the one-line
summary under `What the gate decided:`, followed by a blank line and the exact channel
preview. The heading is reserved and the composed text must fit 16,384 characters.
`approvalPreview(summary, binding, wire, renderable)` is the exact check both use. A host
that publishes entries calls `executor.checkEntry(entry, release)` first: it runs every
content check a send repeats (wire, account binding, terms digest, preview) with the
executor's own bindings, compares the entry with the release, and refuses an account whose
owner record is for another kind. A missing or unreadable account record passes here and
holds the send instead. It writes nothing and returns the refusal reason. Store the entry in
the outbox only after it passes, or the executor can send an entry the host refused.
Both the projector and executor check that a channel carrying the signed envelope
shows the released JWS payload. The gate summary must also pass the channel previews'
character validation. `assertPreviewableText(text)` lets a host check free text, raw and
before JSON escaping, against the strictest human-text carriage (control, invisible or
layout characters and every preview heading) before the text is signed.
`approvalRule`, when present, is unsigned host metadata bound
by the approval digest. Verified mandates and approvals establish authority.

The executor reconstructs the entire preview byte for byte using the summary callback
and the channel's pure, bounded parser of `entry.wire`. A mismatch or parser exception
records `refused(preview-mismatch)` and the `tamper-suspected` and decision audit outcomes
before mandate, approval-store, token or transport requests. Every retry, resend and
pre-dispatch re-evaluation checks again. Existing uncertain commitments survive a
preview refusal.

Email previews contain `To: <To header>\nSubject: <Subject header>\n\n` followed by
the decoded text/plain body and footer (only CRLF becomes LF). Matrix uses content.body;
Teams uses its card TextBlock; Mastodon uses request.status; Discord joins content and
embed footer with LF. When the wire also delivers the signed envelope (email, Teams,
native Matrix), the channel preview starts with the complete signed message as one line of
canonical JSON, then the human text. Direct previews the signed message alone. A channel
whose wire names the provider-side destination (Matrix room and transaction ID, Teams
account and chat, Discord channel, Mastodon instance and account, A2A/MCP endpoint) puts
it first under `Where it is sent:`, one line per identifier, then a blank line; the
envelope check applies to what follows, and a malformed destination section refuses. The
gate summary is also present for footer-only channels such as Mastodon.
Older entries with a wire-only preview, an outdated gate summary or a channel preview
from before the destination section (sst-1ihp) refuse with `preview-mismatch` (a Discord
entry, whose wire gained the channel, with `wire-mismatch`) before mandate, approval,
token or provider work, so nothing is sent under a digest the owner did not see. Any `attempting` or `uncertain` transmission
record remains unresolved. Establish whether the old attempt delivered before
re-proposing the same action. Use a new proposal ID, generate the composed preview,
and ask the owner to approve the new digest. Existing transmission records retain
the terms digest for their original proposal ID.

`runOutboxOnce()` processes the trusted outbox queue. The daemon must call
`onControlOrMandateChange()` on **every** notification or polling-detected change in
control statements or mandate/status. It re-evaluates every queued item without sending.
The daemon must also call `onApprovalChange()` on **every** detected approval-store change,
including new denials, removed approvals and availability changes. Both hooks immediately
invalidate in-flight authority snapshots across executors sharing the transmission store,
before waiting for persistence or queue locks; notifications must reach the hook before
credentials are released.
`status()` is a read-only display projection of the same verified controls, local
HALT and current permission: `stopped`, `paused` (no valid current permission) or
`running`. It grants no authority; transmission always runs the complete gate again.
Every later attempt evaluates again. Halt, policy and proposal checks also run after
lookup and before handing over send credentials, closing asynchronous revocation races.

## Trust and adapter requirements

- `ApprovalStore.findVerified(context)` must use `agent-mandate.verifyApproval` (or an
  equivalent verified adapter) against the supplied owner WebID, proposal, terms digest
  and clock. It must never return parsed-but-unverified approvals. The executor also
  checks proposal/digest/expiry/decision on every authorization path and gives a verified
  denial precedence over autonomous permission as well as positive approvals. A positive
  approval is required when policy demands it, and always when the signed payload carries
  model-written free text (an `authorship` or `content` member) or cannot be decoded: an
  autonomous permission never covers prose the owner has not approved. An approval must
  also carry `shownDigest`, the `shownProposalDigest` (`@jeswr/agent-model`) of the proposal
  the owner was shown. The executor compares it with its own outbox entry; one that is
  absent or of another text leaves the action as `awaiting-approval(approval-of-other-text)`.
  An unavailable approval store queues
  the action as `awaiting-approval(approval-unavailable)` until denials can be checked.
- `ControlStore.listVerified(ownerWebId)` must return only owner-proof-verified controls.
  Future, expired and wrong-owner records are ignored. An active Halt wins timestamp
  ties; a later verified Resume clears it only when the local HALT file is absent.
  Verify with agent-mandate's `lapsedLimits: true`: an owner's SetBindingState that disconnects an
  account or turns an action off stands after its expiry, until a later one permits it again.
  Unreadable controls or HALT state fail closed. `createHaltFileCheck(io, path)` checks
  the real file on every pass, including dangling symlinks; only ENOENT means absent.
  Supply `ControlStore.assertNotHalted` using a synchronous filesystem check as well
  (`createLocalState(...).assertNotHalted` in the daemon). It runs inside the final
  `io.assertAuthority()` dispatch fence, after transport waits, so a new HALT blocks
  delivery immediately without waiting for the daemon's next control poll.
- `accountRecord(account, binding)` is required and maps a host account to the owner's account
  record. Its IRI is the target of the owner's account controls, and its settings are their starting
  point. Beside the mandate check and again after credentials are fetched, the executor refuses with
  `account-send-off` when the account is disconnected or Send is off, and with
  `account-record-unavailable` when there is no record, it can't be read, or it is for another kind
  of account (`accountBinding(record)` must be the channel's binding).
  `accountAccess(account, binding)` gives a daemon the same answer for read, triage and draft. It
  rejects when the settings can't be read, with an `AccountRecordError` that says what is wrong when
  the mapping is. `appliedControls(accounts)` names the newest control read for each mapped account;
  a control for an account the host hasn't mapped is not named.
- `ProposalStore` writes executor-owned outbox dispositions and idempotently upserts local
  `TransmissionSettlement` conversation events through `emitTransmission()`, keyed by
  proposal + status. Apply these events with `agent-model.transition`; they record delivery
  in `state.transmissions` without changing agreement performance outcomes or phase.
  Events carry the durable per-proposal `sequence`; replay ignores older sequences even
  when status upserts reorder events or timestamps coincide. Legacy events count as sequence zero.
  Protocol `receipt` messages remain reserved for performance referencing the active agreement.
  `queued()` must enumerate all pending and unresolved
  items, including those waiting for approval or control/mandate re-evaluation.
  Send/event/audit persistence errors propagate; an audit failure never authorizes a send.
- `proposalTermsDigest(entry)` defines approval identity. Use `createOutboxProjector`
  to build the wire, set `wireDigest` and the composed `proposal.renderedPreview`, and
  calculate `proposal.intent.termsDigest` before requesting approval.
  It covers the complete intent except the digest itself, proposal id, preview, expiry,
  signed carrier, account, wire digest and media type. Changing any term invalidates old approvals.
  `proposalApprovalTerms(entry)` returns the body-free preimage shared with agent-audit:
  action, target, binding, account ID, recipient hashes, wire digest, purpose and a
  `proposalDigest` committing all the private fields above. `proposalTermsDigest` is
  exactly `digestOf(proposalApprovalTerms(entry))`. Approvals made with the earlier
  full-object digest must be reissued; they fail closed under this commitment.
- The binding's `send.validate(wire, { renderable, intent, account })` must verify that
  every intent term (including recipient, operation, parameters, purpose and amount) and
  the sending account describe the signed carrier and actual destination. It runs before
  policy or accounting. A channel's renderable-only validator needs a trusted adapter
  implementing these additional checks. Bindings are trusted code, created only from
  their `/send` exports.
  The executor supplies a send-only TokenProvider projection; wrong-account requests,
  wrong-scope/empty grants and grants resolved after revocation fail closed.
  It also supplies `io.assertAuthority()`, a required synchronous check of the shared
  invalidation revision and the latest credential-time authority deadlines. Every
  binding must thread it through the request-local `beforeDispatch` hook, after all
  asynchronous checks including both DNS/destination preflights and body buffering,
  immediately before underlying fetch or direct delivery, without an intervening await. Invalidated authority
  throws a typed pre-delivery refusal and settles as `not-sent`; unresolved resends
  retain prior uncertainty. Invalidation after a request was issued cannot erase
  its acknowledgement or justify claiming non-delivery.
- `AuditSink` is system-only and must retain historical transmission accounting records.
  Entries contain identifiers/digests, authorization references and outcomes, never
  proposal bodies, provider error text or tokens. `drain()` waits for late settlement
  writes and exposes any background audit/persistence failure.

## Durable transmission and recovery

One executor-owned record per proposal: `attempting → sent | not-sent | uncertain`.
`TransmissionStore.exclusive` serializes decisions, accounting and claims across all
users of that store. `put` must atomically replace and **fsync before resolving**.
The provider is called only after the durable attempt and audit writes succeed.
The daemon must also hold a single-writer process lease throughout provider calls;
a short transaction lock cannot fence another live process's pending request.

`createFileTransmissionStore({ io, directory, exclusive })` implements atomic local
replacement, file fsync and directory fsync using an injected `fs/promises`-compatible
filesystem. Supply a private daemon directory and the store-wide lock. Files are created
0600, new directories 0700. Corrupt/unreadable storage never becomes empty history.
It stores transmission metadata and committed amounts, with no bodies or credentials.
The separate `./testing` export provides explicit in-memory, non-durable seams only.
Records carry a monotonic per-proposal write `sequence`, persisted with every claim and
settlement. Reconciliation preserves positive delivery, then orders by attempt number,
settlement precedence and sequence; timestamps are only a legacy fallback. Missing legacy
sequences count as zero. Trusted operator updates must also advance the sequence.

After a crash, `attempting` is unresolved. Only positive exact-wire `lookup()` evidence
can reconcile it as sent; a search miss cannot authorize a retry. `finalAbsence: true`
permits a retry only if the binding guarantees the old operation did not execute and
cannot later complete. Identical unresolved resend is allowed exclusively for binding
id `a2a` with `idempotentResend: true` and receiver deduplication. All paths are bounded
at **three provider attempts**. Rejected A2A resends retain the earlier uncertainty.
Positive lookup can still reconcile delivery after all three attempts, including for A2A;
the cap prevents further transmissions.
Rejected sends emit non-final `not-sent` transmission settlements while explicit retries remain
available. At the three-attempt bound, a definitive non-send emits final `not-sent`;
successful sends emit final `sent`, and unresolved sends remain non-final `uncertain`.
This finality concerns delivery only: sending does not establish completed agreement performance.

The executor recognizes the channel's actual `ProviderRejectedError` and
`SendNotDispatchedError` classes through `@jeswr/agent-channels/provider/send`, including
subclasses, as explicit rejected outcomes. `SendNotDispatchedError` preserves the cause
of a local failure before any effectful send dispatch, including expiry during approval
or DNS, credential/approval errors and destination refusals. Matrix room-state reads
are preflight; malformed provider responses after send dispatch remain uncertain.
Names and message strings alone never prove non-delivery. Such a pre-delivery refusal
releases a new attempt's commitment and permits
an explicitly requested, freshly authorized retry within the attempt bound. Provider
text is discarded. Other thrown errors remain uncertain; a refusal of an unresolved
A2A resend cannot release the original commitment. Late typed refusals obey the same rules.

Acknowledgements and positive lookups accept bounded provider reference shapes:
Gmail IDs, Graph object IDs (up to 2048 characters, including base64 punctuation),
Graph's deterministic `<awp-…@awp-pilot.invalid>` Message-ID, Matrix `$…` event IDs
(up to 255 printable ASCII characters), numeric Discord/Mastodon IDs and existing
direct/synthetic references. Whitespace, controls and unsupported shapes remain uncertain.

Timeouts do not cancel the original call. Pending requests remain guarded across
executor instances sharing a store, and late outcomes are persisted. Positive delivery
evidence cannot be downgraded by a late rejection. `sent` history in either the local
store or audit ledger prevents another send, including after local-store compaction.
An operator may resolve an uncertain record through the trusted store; an ordinary
approval or a forged proposal state is not evidence of non-delivery.

## Accounting

Limits use the union of outbox transmission records and ledger history, deduplicated by
proposal id. Attempting, uncertain and sent obligations count their **committed** amounts;
not-sent obligations are released. Retries replace their own reservation. Conflicting or
corrupt accounting records fail closed. Checks and new reservations share the claim lock. Amounts are summed as exact decimal
JSON-number values, so binary floating-point rounding cannot erase a commitment. A retry
after a definitive non-send reserves against its new commitment time.

Per-recipient contact rate uses rolling 24 hours; global sends/day and spending/day,
week and month use UTC calendar boundaries (week starts Monday). Hard breaches refuse;
soft breaches requeue as `confirm-required` with a reason. A normal action approval does
not bypass a breached cap: usage or the owner's signed mandate must change first.

The agent-mandate VC verifier returns the signed `currency` when present. Its spend
operands cover days and weeks. The executor supports `spendPerMonth` when the host
supplies a verifier that authenticates the monthly limit. A spend limit requires an
authenticated matching currency. Mixed-currency obligations require confirmation or
refusal according to the signed limit's soft or hard setting.

Run the package's lint, dependency-first build, typecheck and test scripts, and root gates.
Tests enforce 100% per-file branches/functions/lines/statements, exercise real fsync and
process death, and exhaustively check 256 halt/resume/file control sequences. They use
synthetic identities and injected provider transports only.
