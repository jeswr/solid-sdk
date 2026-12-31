<!-- AUTHORED-BY Codex GPT-6.2 Sol -->
<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-80a) -->
<!-- AUTHORED-BY Claude Opus 5.6 -->

# Gate adapter

Source preview for assistants that connect to a local MCP server over stdio. The adapter
holds the gate key, runs the reference runtime and keeps its evidence ledger. Use fictional
data and peers for evaluation. This package is private and has yet to receive an outside
security review. Hosting and live peer operations are the operator's responsibility.

**The operator must isolate the assistant.** Disable the assistant's other network tools,
shell, filesystem tools and access to this process's state or environment. Apply equivalent
restrictions to any code the assistant can run. The adapter controls its own channel only.
Launch the stdio server under a dedicated gate OS account through a trusted launcher that
provides only the stdio streams to the assistant.

## Trust boundary

After provisioning, each party holds keys or access that the others do not have.

| Party | Holds | Can do | Cannot do through the adapter |
| --- | --- | --- | --- |
| Assistant | the stdio pipe | read admitted facts, propose an installed operation, read its status | approve, choose a peer or endpoint, change the mandate, read a key |
| Gate account | the gate key, runtime state and record | release what the mandate permits, present requests, submit answers | sign as the principal |
| Principal | the owner key, a pinned copy of the gate's public key | sign mandates and answers | edit the record |
| Peer | its own keys | answer a request the gate sent | reach the assistant without passing the inbound gate |

The approvals folder is shared by the gate and the principal, and neither side trusts its
contents. Someone who can write to it can delay an approval by removing or withholding
entries. They cannot forge a request or an answer, because each is signed and names the
exact action.

The adapter does not protect against:

- an assistant that has another way out, such as a shell, a browser or a second MCP
  server, or that can reach the gate account's files;
- whoever controls the gate account or root on that machine;
- a principal who approves without reading the request;
- a harmful claim in an admitted fact. Peer text is labelled with its source, and the
  assistant must still treat it as data.

## Compile

From the checkout root, with Node.js 24 and the workspace dependencies already installed
and built.

```sh
(cd packages/agent-reference && npx --no-install tsc -p tsconfig.build.json && node scripts/copy-generated.mjs)
pnpm --filter @jeswr/agent-gate-adapter run build
```

The commands below refer to the package's `bin/adapter.mjs` and `bin/approve.mjs`. Invoke
them directly from the checkout, or put them on the appropriate account's command path.
The adapter refuses runtimes with a configured independent record mirror at startup.

## Provision

1. As the principal, run `answerable-adapter --dir "$GATE" init --owner-dir "$OWNER" --actor "$ACTOR" --owner "$PRINCIPAL"`
   with two HTTPS identity IRIs. This produces a public introduction card, a private gate
   key, an owner-signed representation for the installed mortgage operation, and a deny-all
   mandate. The principal key is created under `$OWNER/<gate-directory-name>/owner.private.jwk.json`,
   next to `gate.public.json`: the principal's pinned copy of the gate's public key, which
   verifies every approval request the gate presents. The approve command accepts that
   file only when the principal's account owns it and no other account can write it.
2. Keep the owner directory readable only by the principal's OS account, or keep the key
   on the principal's device. Give the gate account ownership of `$GATE` with mode `0700`
   and exclusive access to its private contents. Separate directories under one account
   do not isolate the key. The `serve` command refuses to run as the provisioning user
   or as root and takes no principal key path.
   Create an approvals directory outside both private directories. For two local OS
   accounts, use a dedicated group with only those accounts, a setgid directory with
   mode `2770`, and group-read access to the created request and response files. The
   principal needs write access to that directory. Do not set the sticky bit (`3770`):
   the gate claims answers by renaming them and removes settled entries. Neither account
   has to trust the folder's contents: requests are signed by the gate, answers by the
   principal, and each side checks the other's signature before using an entry.
3. Compare both public key thumbprints with the peer out of band, then run
   `answerable-adapter --dir "$GATE" pin peer-card.json --party-thumbprint="$PARTY_KID" --actor-thumbprint="$ACTOR_KID" --default-lifetime-days 365`.
   Choose a positive whole number of days if either key lacks an expiry. Each pin
   expires at the earlier of its stated expiry and the end of that period. The
   programmatic option is `defaultLifetimeDays`.
   The card must list the exact HTTPS endpoint you will use.
4. Have the principal sign a mandate for the actor, using the engine's
   `mechanisms/mandate` signing API on the principal's device or account. Install the
   signed file with `answerable-adapter --dir "$GATE" mandate mandate.jws`. Perform
   local pin and mandate updates while the server is stopped. The engine checks the
   installed mandate on proposals and released actions.

## Connect

Configure your assistant's stdio MCP client to launch the following command under the
gate account:

```sh
answerable-adapter --dir "$GATE" serve --approvals "$APPROVALS" \
  --peer "$PEER_ACTOR" --endpoint "$PINNED_HTTPS_URL" --binding a2a
```

For a peer running the reference engine's signed-message MCP binding, use
`--binding mcp --channel-token "$TOKEN_FILE"`. The gate account owns this mode-`0600`
JSON file with `value`, `issuer` and `resource` fields. Set `resource` to the exact pinned
endpoint. Provision and rotate the channel credential with the peer. Both bindings use
guarded HTTPS POST and accept synchronous signed replies. There is no listener for
independent peer submissions. In-process tests use the engine's direct byte carriage.

A host can install its own `Carriage`. It returns the peer's replies. If the adapter is to try a
message again by itself, the carriage must send it through the engine's `transmit` and say so with
`transmits: true`. A carriage that calls `transmit` without this mark gets a refusal from it for a
message that the engine keeps until it is sent.

Without the mark, the adapter saves that the message is on its way before the carriage gets it, and
does not try it again, whatever comes back. A list of replies, also an empty one, means that the
peer took it, except when a reply turns a final answer of ours down: then that answer stays owed.
With `"not-sent"`, `"waiting"`, `"uncertain"` or an error the delivery stays
`unresolved`, and the caller can start the operation again. Only an acceptance without its final
answer, and that answer, still go again unchanged, because version 0.2 of the agreement rules asks
for it. The peer's agent drops a second copy of them.

`directCarriage` and the engine's `DirectBus` are helpers for tests and examples in one process.
They do not give a peer's adapter its admission receipt, and a reply that is lost on the way is not
kept for a later try.

The installed operations are `mortgage.apply` with numeric `propertyPrice` and
`loanAmount`, and `mortgage.decision` with the earlier application `proposalId`.
The operator can supply a local JSON wallet to the mortgage handler with
`--wallet FILE`. Each entry has a signed `jws` and corresponding `statement`.
Set up the reference trust store's source pins and rules before supplying the wallet.
The engine checks every wallet statement before it becomes available to the handler.
If the principal's policy allows an onward recipient, configure it with repeatable
`--allow-onward IRI`. The engine still checks the actual terms and mandate.

The assistant sees four tools.

- `inbox` returns admitted incoming facts and supported mortgage receipts with source,
  terms and quality labels. A receipt describes what its peer reports. Treat its note
  as data.
- `propose` takes an operation and input object. It returns a proposal id plus
  `go` with a ledger receipt, `ask-principal` with a request id, `waiting` when the
  engine keeps the step until its agreement is in effect, `stop` with a
  reason code, or `unknown` with a reason when the outcome cannot be established. A
  receipt records the gate release and the committed record head. `delivery: unresolved`
  means the adapter could not confirm the full exchange. A receipt without `head` means
  no saved record head was available after the release; check it with `status` below.
- `status` takes the proposal id and returns its current outcome. A proposal waits only
  on the hold its own step made, never on another request in the same conversation and
  never on an earlier or later hold of the same action. Besides the engine's reason
  codes, `stop` can carry these adapter reasons.
  `approval-prompt-missing`: the gate held the action without a prompt bound to its
  digest, so it is not presented or answered (the status follows if the gate later
  prompts for the same hold). `approval-not-pending`: the hold left the engine and the
  record shows no answer for it (expired, closed, stopped, or superseded by a new hold of
  the same action). After an answer, the outcome comes from the committed record for that
  one hold: `go` only when a `message-out` row carries the approval binding for that
  action and that answer, `approval-denied` for a deny, the gate's reason when it refused
  the action on re-evaluation, and `not-authorised` or the engine's reason when an
  approved action was not released (for example a final release check refused the
  message). An approved action that the gate holds again follows the new request only
  when the engine reports that hold as the continuation of the same submission; from the
  record alone (after a restart) the proposal stops instead.
  Refusal messages the engine sends are still handed on. `unknown` carries `interrupted`
  (the adapter stopped while running the proposal and nothing it held could be
  attributed) or `approval-outcome-unknown`: the committed record cannot decide yet,
  because no saved checkpoint verifies or rows past it exist, or the operation failed after
  the engine held its action. Such a status stays linked to its hold and is settled once the
  record is saved. An operation that fails with nothing held stops with `adapter-error`.
  The committed record is the ledger's physical prefix through the checkpoint the runtime
  last saved with its state, verified to end there. Rows past it are never evidence.
- `recall` returns labelled facts held in gate memory.

## Review approvals and inspect the record

Under the principal account, run
`answerable-approve --approvals "$APPROVALS" --gate-key "$OWNER/<name>/gate.public.json" list`
to read the gate's requests. Then run the same command with
`--key "$PRINCIPAL_KEY" approve "$REQUEST_ID"`, or substitute `deny`. Both commands
verify the gate's signature over every request field (prompt text, digest, actor,
issuer, conversation, payment binding, issuance, issue time and the record position of
the hold) against the pinned gate key before showing or answering it; a replaced,
unsigned or differently signed request is skipped or refused. `list` prints each
request's `requestHash`. Pass it to `approve` or `deny` as `--request-hash HASH` to sign
only that exact request; if the gate re-signed the request in the meantime the command
refuses. The command signs a short-lived answer bound to the exact action, and its id
(`urn:awp:gate-answer:<requestHash>:<uuid>`) names the exact request it answers.
The adapter checks the answers in the background. The assistant can observe the outcome
with `status`. The assistant's MCP connection has no approval method.

On startup the adapter recovers the ledger to its saved checkpoint before processing
retained answers. The adapter enables `retainApprovalPrompts` so the runtime saves
each question with the pending action and its signing scope in the private checkpoint.
The adapter publishes the shared request atomically from that checkpoint. A renewed
hold keeps the action digest as its request ID and gets a fresh signed issuance. If the
runtime reports that it held the proposal again during resume, `status` follows the
proposal to the current request.
For a legacy checkpoint, the adapter can resume an already published request if its
question matches the private `gate-prompts` file and its signing scope matches the
saved action. An unsigned legacy request also needs a single committed hold of that
digest and gets a new gate signature. A malformed or unmatched legacy request stays
withheld, with its file and any queued answer preserved. The action remains parked
and `status` reports `stop` with reason `approval-required`. The shared withholding
marker makes `list` omit the request. Both `approve` and `deny` check the marker before
signing and again before queuing the answer. If the adapter cannot clear the marker,
it reports a publication failure and keeps that hold parked with its answer for a
later poll. The adapter continues to process other holds.

Each request carries the prompt the gate bound to that action's digest, never text from
another event, and names the hold it presents. The adapter keeps its own signed copy of
every request it presented, restores a removed request while the hold is pending,
replaces an entry that differs, and retires requests once their action leaves the engine.
A new hold of the action, a new prompt or a new payment binding gets a newly signed
request, and a hold that is not yet on the committed record is not presented. The adapter
submits an answer only while its request is presented, and only when the answer is a
canonical compact JWS that names that request's digest and the hash of that exact
signed request; an answer to an earlier issuance (for example an older request a group
writer put back) is refused. It first claims the answer by renaming it, so a newer answer
is never deleted. It marks the answer `in-flight` before submission and `submitted`
after, under the hash of its canonical form, so the same answer is never submitted twice
and a stop cannot lose one: claims a stopped process left behind are taken up again at
the next poll, and an `in-flight` answer is submitted again unless the committed record
already holds the engine's approval row for its exact bytes. It saves the outcome before
removing any folder entry; a removal that fails is reported and does not stop other
approvals. Answers that name another request or issuance, unreadable or non-canonical
answer entries, already-submitted answers and answers the engine does not accept are
removed with a notice; the request keeps waiting for a new answer. Claims, answers and
answer markers for actions that are neither pending nor awaited are removed.

The CLI polls every 500 ms and writes notices to standard error when they first
appear and when they recur after a poll without them. If you embed the adapter,
call `pollApprovals()` to collect notices. It returns the latest 128 notices retained
from startup, `status()` checks or failed polls, plus all notices from the current poll.
An initial message counts any older notices omitted. Separate rejected answers can
produce identical notices. A persistent failure appears once per poll.

`list` skips unreadable, symlinked, unsigned, malformed or misnamed entries and
reports them on standard error. File names come only from checked digests and final
components are never followed as symlinks. On Linux both commands open the folder once
and work through that open handle, so a later swap of the folder or a parent for a
symlink cannot redirect them; the handle is closed when the command ends. Where no
open-handle path exists (other systems, or Linux without `/proc`), the folder's canonical
path is used only if it names the very directory that was opened and checked (same
device and inode). It is then re-resolved on each use, which does not protect against a
later swap, and `serve` says so on standard error at startup.

Answers queued before an upgrade to this version carry no request hash and are refused
with a notice; sign them again. Saved proposal statuses from earlier versions are
migrated when the adapter starts, but only when the record holds exactly one hold of
their digest; otherwise the status becomes `unknown` and a notice says so.

While the record is unsettled (rows past the saved checkpoint, for example after a failed
state save) the adapter neither publishes requests nor takes answers: the engine's pending
entry may belong to a hold that is not on the record yet. Answers wait in the folder. An
answer that went to the engine stays claimed and `in-flight` until the engine definitively
refused it with its state saved, or the saved record holds its approval row; a submission
that throws is submitted again at a later poll, and after a restart the engine's saved
state decides whether it is still waiting. Signed requests and prompts are kept while the record is unsettled
and while a claimed answer names them, so a restart that restores the hold can still use
the answer.

When reconciling after a restart, the adapter follows a renewed hold if it saved the
proposal's link to that hold. An earlier link alone cannot establish that a later hold
of the same digest came from the same submission.

The adapter refuses to start with a runtime that has a record mirror (`gates.recordMirror`).
It checks the runtime's public `hasRecordMirror` flag before creating state directories.
`serve` starts the runtime with mirroring disabled.

Run `answerable-adapter --dir "$GATE" status` to verify the record the way the engine
trusts it: only rows up to the head saved with the runtime state count as recorded. The
output shows `ok`, the saved `head`, the observed file `ledgerHead` and the check of the
recorded rows. Rows past the saved head (a crash between a ledger append and the state
save, or a write in progress) appear under `uncommitted` and make `ok` false with exit
code 1. In that case `observedLedger` checks the entire file through the observed head.
The adapter drops a recoverable tail at startup after verifying the saved prefix.
The read-only status command fails if the active ledger contains an incomplete append,
which the adapter can recover against a verified checkpoint. Run the check while the
server is stopped for a settled answer. For a ledger in the legacy JSONL format the check is stricter than the
engine's recovery: the engine can drop an interleaved row from the last retained JSONL
segment and resume, while this check reports any row out of physical order before the
checkpoint as `ok: false` and `recoverable: false`. A legacy ledger in that state may
still start.

### Messages that wait for their agreement

Version 0.2 of `signed-offer-acceptance` lets a replacement or an early end wait for the
offeror's receipt or refusal. Until it arrives, the engine sends no step under the old or
the new agreement. The engine keeps such a step, and the adapter follows it:

- `waiting` with reason `pending-agreement` means that the step is prepared and nothing
  was sent. When the receipt or refusal arrives, in any later message, the step is
  released and sent, held for the principal, or stopped with the engine's reason.
- `go` with `delivery: waiting` means that the gate released messages and at least one of
  them has not gone out yet, because a change overtook it or a try failed before anything
  was sent.
- `completed` means that every message that the proposal made was sent and every reply to it
  was read. An acceptance needs its signed final answer. For any other message, a result without
  a message also means that the peer has nothing to say. Otherwise the delivery is `unresolved`. What a reply leads to, such as a further
  message or question, is sent or asked in its own conversation and is not part of the
  proposal's outcome.
- A send with an uncertain result is `unresolved`. The engine doesn't repeat an ordinary
  message, unless the process stopped in the middle of the send. Under version 0.2 it does
  go on with two messages, with the same signed bytes: an acceptance without its final
  answer, until its agreement ends by its own terms or is recorded as ended, and a final
  answer that is still owed, when the acceptance comes again. The receiving agent drops a
  second copy. An answer with a JSON-RPC error, or with neither a result nor an error, is an
  uncertain send, also when its HTTP status is not 2xx. A gateway that has passed the
  message on can still answer with one. The adapter then goes on with the other messages of
  the batch.
- `unknown` with `outcome-not-recorded` means that neither the engine's state nor its
  verified record shows what became of a message, for example after the record was pruned.
  An outcome that was read from them before stays as it is.
- `unknown` with `interrupted` has three causes: an answer to a question is on record and the
  process stopped before the adapter could save which message it was for, the engine could not
  save an offer or another message that the operation made, or the process stopped after the
  engine saved a message and before the adapter noted it. In the second case the proposal goes on
  as soon as any later save takes the message along, also when that happens before the operation
  returns. If the process ends before that, the message is lost and the reason becomes
  `outcome-not-recorded`.

The engine saves these messages with its own state, so they survive a restart. At start-up
the adapter first ties them to their proposals and then goes on with them. A proposal that
was cut off after its messages were noted is followed too. One that was cut off while its operation
ran stays `unknown`, because nothing says which messages the operation made. The engine still
sends those that it lists. If the operation left a question to the principal, the adapter finds
that question again and the proposal becomes `ask-principal`.

An acceptance without its final answer, and a final answer that was not delivered, are sent
again when the adapter checks for answers, with the same growing pause as below, until the
engine no longer lists them. Work under an agreement waits while the receipt before it is owed. A
receipt has gone when the peer gives a result, unless that result holds a signed `refuse`,
`indeterminate`, `unsupported` or `challenge` that answers it. The three bindings have no other way
to say that a receipt was not taken. A peer without it sends its acceptance again, and gets the
receipt with the answer.

The adapter's own answer to an acceptance can wait as well, because its recipient is blocked or
because sealing it failed. The same check makes and sends it when that has passed, and refuses an
acceptance whose question to the principal has expired.

An offer that an operation of this agent made, and that was saved and never left, is sent later in
the same way, for example after the process stopped, when the peer's tools could not be read, or
when the peer's name could not be resolved. The engine lists it until it is answered, withdrawn or has ended. These offers are not listed:

- A counteroffer that goes back at once as the reply to the peer's message. There is no independent
  retry of it, also when the principal had to allow it. A peer that repeats its message gets it
  again while it is open. Only a finished message that waited for the principal's yes is listed.
- An offer that the engine makes while it receives the peer's description. It goes at once with
  the result of that step.
- An offer that an earlier version of the engine saved. That state does not say whether the offer
  went out through this adapter. If it surely never left, make it again.
- An offer whose first try leaves open whether it arrived, such as a lost connection. Ask the peer
  before you make another.

In a few rare cases the status is less exact than it could be. A proposal with several
messages can stay `unresolved` after a restart, or when an approval leads to a second
question that names no message. An exchange stays `unresolved` when the process stops
between the answer and its note here, when a final refusal names the acceptance only in its
body, or when it comes just before a repeat. An HTTP error status whose body is no JSON-RPC
answer to the call ends a batch like a network failure. An answer that another caller of the
runtime took in first can leave the delivery `unresolved`, and so can an answer that comes
after a refused one under version 0.1. A proposal can also stay `unresolved` when its signed
reply only comes in a later exchange, or when the peer answers with another message in place of
the reply.

If a message cannot be sent yet, for example because a status lookup failed, the adapter
tries again when it checks for answers. Each message has its own pause, which grows from 30
seconds to one hour. An MCP peer's tools are read before the engine's last check, so nothing
comes between that check and the send. During a stop by the principal they are not read, and
the message stays with the engine.

On a host that accepts both versions, each message and proposal follows the version of its own
configuration. One operation must make messages of one version only.

The preview has no automatic retry of unresolved sends. The engine keeps its outbound
and transmission records for operator inspection.
