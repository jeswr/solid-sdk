<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 merge) -->
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10-c) -->
<!-- AUTHORED-BY Codex GPT-6 (Review round 5) -->
<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-80d) -->
<!-- AUTHORED-BY Claude Opus 5.5 (L2 S1) -->
<!-- AUTHORED-BY Claude Opus 5.6 (setup guide, built-in host) -->

# @jeswr/app-agent-daemon

Your personal agent. It runs on your computer, reads your pod, and answers you in the
Agent app of the suite.

## Set up your agent

You need Node 24, [pnpm](https://pnpm.io/installation) and a pod on a
[Community Solid Server](https://github.com/CommunitySolidServer/CommunitySolidServer).
This package is private, so it runs from a clone of this repository:

```sh
git clone https://github.com/jeswr/solid-sdk.git
cd solid-sdk
pnpm install --frozen-lockfile
pnpm --filter @jeswr/app-agent-daemon... build
alias awp="node $PWD/apps/agent-daemon/bin/awp.mjs"
awp setup
```

`awp setup` asks four things, and you can stop and run it again at any point:

1. **Your pod.** Your WebID, or just your pod's address.
2. **Signing in.** Either your account's email and password, used once to make a token and
   never saved, or a token you make yourself on your server's account page. Signing in again
   with your password deletes the token `awp setup` made before. A token you pasted stays until
   you delete it, and so does one made before setup kept a note of which is which.
3. **You.** The name it should call you, and your time zone.
4. **An AI model.** An Anthropic key (Claude Opus 5.6, or Claude Sonnet 5.6), an OpenAI key,
   or none for now. Your questions, and what the agent reads to answer them, go to that
   provider, which charges your account. **Claude Opus 5.6 needs an Anthropic organisation that
   keeps data for 30 days.** One set to zero data retention is refused with every question:
   choose Claude Sonnet 5.6 there.

Your agent stops using the model for the day after about $5.00 or 300 requests, whichever comes
first, and says so in the conversation. Run `awp setup` again to change either limit. The cost is
an estimate: the last answer can go a little over, a question that fails before the provider
reports its cost counts as a typical answer, and the tests that `awp setup` and `awp doctor`
make aren't counted. For a firm limit, also set one in your provider's account.

It then tests each part and says what to do about anything that fails. Start the agent and
say hello in the Agent app:

```sh
awp run
```

| Command | What it does |
| --- | --- |
| `awp doctor` | Checks every part again |
| `awp status` | Says whether the agent is running, and how much of the model it used today |
| `awp halt` | Stops it at once, even if your pod can't be reached |
| `awp resume` | Undoes `awp halt`, after you press Resume in the Agent app |
| `awp unlock` | Tidies up after it was cut off, for example by a power cut |
| `awp setup` | Changes the model, its key or its daily limit, or signs in again |
| `awp install-launchd` | Starts it when you log in, on a Mac |
| `awp install-systemd` | Starts it when you log in, on Linux |

**What it can do today.** It answers questions from what is in your pod, and remembers things
you ask it to with `/remember` once you approve them. Without a model it still runs: it says it
has no model yet, and stop, resume, approvals and `/remember` keep working. It can't send email
or messages: no accounts are connected by default, so it is given no way to propose an action.
On Linux it is started again after a failure, up to 100 times a day. After that it stays stopped
until you run `systemctl --user reset-failed jeswr-agent.service` and start it again.

`awp login` and the channel packages need a host of your own (see
[Compose your own host](#compose-your-own-host)).

**Where things are kept.** Settings, the sign-in token, the model key and the activity log are in
a folder only you can open (`awp status` prints it). `awp --dir <folder> <command>`, or the
`AWP_HOME` variable, keeps an agent somewhere else. The key that controls the agent's safety gate
is in a separate folder beside it, named `<folder>-owner-key`. Nothing secret is written to your
pod. To take away the agent's access, delete its token ("Personal agent") on your server's account
page.

The rest of this page is the reference for people working on the daemon.

## Reference

Experimental, private Node 24 ESM application for A-012 / sst-wpz. The pod connects
its Reader, Proposer, executor and UI. Default operation opens no listening port.
Explicit `login` uses the credential package's PKCE loopback listener.

`composeDaemon` obtains a client-credentials DPoP session through
`@jeswr/pod-auth/node`, creates the storage client and notifications client using
that session's fetch, and calls a trusted `prepare(workspace)` host factory.
Before login, `composeDaemon` requires `storageRoot` to be an absolute URL within
one of `credentials.boundary`'s roots. It applies the same check to the discovered
root before creating the workspace.
Credentials stay in pod-auth. The factory supplies explicit accounts, an inbound gate, runtime memory, a gateway,
an executor, verified authority stores, an audit writer and durable local state.
`createDaemon` accepts the same already-composed capabilities for embedded hosts
and offline tests. No provider, account or permission is inferred from pod content.

`PodWorkspace` requires an injected Solid `storage: StorageClient` alongside `io` and
`root`. Composition shares the one `createPodClient` result with notifications.
Workspace reads, writes and container creation use that client; `io` remains the
scope-checked transport seam for the legacy inbound importer. Snapshot writes keep
their unconditional semantics (`ifMatch: '*'`), while index edits use the observed
ETag and proposals use conditional creation. Non-Solid storage is refused at construction.
Fixed destinations use the shared `createAt` helper, which rejects URL spellings that
would change on name encoding before any create request (for example `x:y.ttl` and
`x%3ay.ttl`; `x%3Ay.ttl` is accepted). Proposal IDs must pass the shared
`isExactChildUrl` predicate for a direct `.ttl` child of `proposals/`; other IDs use a
deterministic digest location. Cached IDs from older runs are repaired and saved before
outbox projection, preserving replay without another Proposer call, but only when no
earlier pass reached projection. Older releases accepted any `proposals/**.ttl` ID and
projected into the outbox before auditing or publishing, so ledger evidence for the
result's model calls or proposals, or a resource already at the legacy URL, means the
outbox holds that legacy ID. The daemon then keeps it end to end (idempotent outbox
replay, read-only confirmation of the published resource, same audit evidence) rather
than adding a second outbox entry. If such a legacy proposal was never published it
fails closed with `Legacy proposal already projected; manual migration needed`.
A projection interrupted before any audit append or publication leaves no such evidence
and cannot be detected from the daemon's side; recover it by reconciling the outbox.
Only a taken name reported as Solid's remapped
412 permits proposal replay or index-create retry; a real 409 remains a write failure.
After a container-create conflict, a fresh HEAD must confirm the container exists.
The workspace root and both memory containers must advertise a unique WAC ACL
document within the configured storage root via `Link: <...>; rel="acl"` on HEAD.
The daemon replaces those documents with owner-only grants before writing content.
Missing, ambiguous or out-of-scope links stop initialization.
Read bounds and existing CLI error messages are retained.
`createMemoryPod(root?)` now exposes SDK memory `storage` and a fetch adapter sharing
that state, with request records and resource snapshots for offline assertions.
Its named-create adapter forwards the SDK memory backend's name-taken 412 directly;
collisions between resource and container paths retain 409.

The deployment supplies the owner-discovered private Type Index URL (already linked
from the owner's preferences document). Registration preserves existing RDF and
uses ETags, retries at most three conflicts, and refuses unreadable indexes or
missing validators. A missing index is created owner-private. The registration
uses `solid:instance` to identify `<storage>/agent/` as `agent:AgentWorkspace`.
Provisioning the preferences/profile links remains the host's responsibility; `awp setup`
does it for the built-in host, and edits the public profile only after asking.
On every start, after the owner-only workspace ACL and before any inbox content, the
daemon writes `agent/descriptors/agent.ttl`: an `agent:ImplementationDescription` whose
`agent:describes` is the configured agent WebID. The owner's app reads the agent's
identity (the mandate subject) only from that resource.

Each enabled account is processed serially, including accounts sharing a binding:

1. List within item/byte bounds from its durable cursor.
2. Parse each message once and check it against the inbound gate. Finish checking the
   entire batch before starting the import.
3. Import admitted messages and unstructured observations through M1 `importInbound`.
   The owner-only ACL precedes raw bytes, the provenance
   graph and canonical chat data. Account inboxes are separated under
   `agent/inbox/<binding>/<opaque-account>/`.
4. Give the gateway Reader the gate label and run deterministic-first triage.
5. Call the Proposer only for independently owner-flagged threads or admitted
   messages, with the gate verdict included in its input. Its
   context supplies the gateway's read-only pod and memory tools.
6. Stamp and create proposals only inside `agent/proposals/`; an identical replay
   is safe, but a conflicting rewrite fails. Save each stamped Proposer result in
   durable local `proposalResults` before outbox projection. Replace that cache with
   the finalized proposals and any gate refusals before pod publication or model
   counters, and reuse it when a batch retries, including empty results. Commit the ingest
   cursor only after the entire batch succeeds.
7. Run the executor's outbox pass. It alone owns send capabilities and credentials.

Email polls every 120 seconds, chat every 30, social every 300. The control watcher
subscribes to `agent/control/` and `agent/approvals/` through pod-notifications with
30-second polling fallback. An independent 30-second reconciliation also covers
edits/removals missed by container push. Hooks invalidate in-flight executor
snapshots immediately on hints, resync and loss of notification availability.
Heartbeat RDF is written at startup and every 60 seconds to
`agent/control/heartbeat.ttl`, including while ingest is suspended.

The owner's account settings are asked for through `executor.accountAccess` before an account is
listed, again before its messages are imported, and before each message is triaged or drafted for.
A disconnected account or one with Read off is not listed; if that happens during a batch the batch
stops and keeps its cursor. With Triage or Draft off, messages are still imported and no model call
is made for that step; they are not picked up again when it is turned back on. Settings that can't
be read allow nothing. The executor checks Send itself, for every proposal including those from
owner conversations. A proposal from an owner conversation is refused (`account-draft-off`) before it
is signed when Draft is off for any configured account on its channel, and the reply says so; a
channel with no configured account has no Draft switch to ask. The executor's required
`accountRecord` lookup maps each account ID to its record, for example with `workspace.account(url)`.
An account without a fitting record is not used, and the log says why. The heartbeat's
`agent:appliedControl` names the newest account control the agent has read for each mapped account,
so the owner's app can say it arrived.

The host must construct the executor with fresh, cryptographically verified owner
controls, approvals and mandates: parsing RDF is insufficient. Its local HALT check
must read `createLocalState(...).halted` on every gate pass, and use its
`assertNotHalted` as the control store's synchronous dispatch check. Wire/action validation,
exact approval terms, accounting, durable transmissions and send adapters remain
executor obligations. The daemon derives body-free evidence
with `proposalApprovalTerms(entry)` from agent-executor, including account-bound
recipient hashes, the exact wire digest and a hash committing the full private
proposal, carrier and expiry. It records `digestOf(terms)`, matching the executor's
approval digest. Its audit adapter supplies `append`, `entries` from that same durable ledger, and `sync` to
retry mirroring existing evidence without appending duplicate records. For an
`AuditWriter`, use `entries: () => ledger.entries()` and
`sync: () => mirror.sync(ledger.entries())`. The daemon never imports a channel
send subpath or a model SDK.

`createProcessLease(directory)` creates a private exclusive process lease and
holds it through executor drain, including timed-out provider requests. Crash
leases are intentionally not stolen: establish that all previous writers and
provider calls have stopped before operator recovery. `createLocalState(directory)`
provides atomic fsynced cursors and proposal results, local HALT and safe status.
Retain proposal results across cursor retries and process restarts. Use a dedicated
private credential-store directory whose parent already exists.

The `awp` executable dispatches `run [--connectors]`, `once [--connectors]`, `halt`, `resume`,
`status`, `accounts`, `connectors`, `login <profile>`,
`stats [--ledger <path>] [--task <id>] [--format json|csv]`, `audit <artifact> [--at <instant>]`,
`install-launchd` and `gate`.
`createCliHost` connects those commands to a daemon or lazy composition factory,
local state, credential helper and ledger. Prefer a lazy factory: local commands never
authenticate, and run/once close the pod session after draining. Task statistics verify
retained evidence and group records by explicit runtime-assigned task labels.
Unassigned records are reported separately; task IDs are never inferred from proposals.
Audit delegates to agent-audit's independent anonymous verifier.
Both `run` and `once` receive the CLI shutdown signal. Cancellation during ingestion
prevents a new outbox execution pass, while watcher cleanup and executor drain
finish under the process lease. A signal passed to `once` still runs only one pass.

### The built-in host

When no preload has configured a host, `run`, `once`, `halt`, `resume`, `status`, `stats`,
`audit` and the installers use `createBuiltinHost` (`src/builtin-host.ts`) with the settings
`awp setup` saved. It composes the parts described on this page:

- the owner's client credentials, from the private credential store, bound to the storage root and
  to the same server's `/.notifications/` folder;
- controls, approvals and mandates from `createPodAuthority`, each checked against the keys in the
  owner's WebID profile every time it is used. A profile or folder that cannot be read counts as
  stopped, and so does an unexpired Halt that cannot be verified and is newer than the last
  verified Resume;
- the inbound and outbound gate, whose owner key setup creates in a separate directory;
- a `FileLedger` mirrored to the pod, owner memory with signed approvals, and the executor with no
  accounts or bindings;
- the model gateway with fixed bounds for each answer: 9 model turns, 16,000 output tokens a turn,
  two retries and three minutes. The model is told the time, the time zone and the owner's name.
  Where each app's data is comes from the Type Index, which any app can write, so only places that
  exist are listed and they go in the untrusted data, never in the instructions;
- a daily limit on the model (`src/usage.ts`), counted in `model-usage.json` in the agent's folder
  and by day in the owner's time zone. Each run first counts 9 requests and one full answer, and
  corrects that when it ends, so a crash can't make a run free. Input is counted at the full price
  even when it was cached, and a model without a known price at the highest known one. If the file
  can't be read or written, the model isn't used.

The agent signs in as the owner, with the owner's full access to the storage, because that is
what Community Solid Server tokens grant. The model's tools are read-only and stay inside the
storage root. A pass that fails because the pod is away is retried after 5, 15 and 60 seconds and
then every 5 minutes. After five failures in a row with the pod reachable the agent stops.

A lease left by a crash is still never stolen: `awp unlock` removes it only when its process is
gone and the operator says yes. On Linux the lease also names the computer's current start
(`boot_id`), so a restart is recognised without trusting the clock. Elsewhere, when a process with
that number exists and only the clock says the lease is older than the last start, the agent says
that it can't tell.

Setup keeps an identity it finds in `agent/descriptors/agent.ttl` only if it is one of the two an
agent of this suite has (`agent/descriptors/agent.ttl#agent` or `agent/card#agent`). Anything else,
including the owner's own WebID, stops setup. `awp status --json` prints the machine-readable status.

### Compose your own host

A trusted local Node preload calls `configureCli(host)` before the executable, and then takes
every host command in place of the built-in host:

```sh
node --import /absolute/private/compose.mjs apps/agent-daemon/bin/awp.mjs run
node --import /absolute/private/compose.mjs apps/agent-daemon/bin/awp.mjs once
node --import /absolute/private/compose.mjs apps/agent-daemon/bin/awp.mjs halt
```

Accounts and send bindings need this explicit composition, because the stacked registry
remains a scaffold and channel send factories are executor-only. Commands requiring a host
fail closed when there is neither a preload nor a finished setup. Help and offline `stats --ledger <path>` need no
composition; they never authenticate or send. Preloads
must be inert until a command needs their capabilities; keep secrets out of argv,
logs, plist arguments and source control. No deployment module is downloaded or
loaded from pod data.

## Inbound gate

`DaemonOptions.gate` is required for embedded and authenticated hosts. Configure
`gate: createInboundGate({ directory: join(stateDirectory, "gate") })` and use
`createProcessLease(stateDirectory)` for the daemon. Each run opens one reference
runtime after acquiring the process lease and closes it after executor drain.
Gate state, the reference ledger and body-free verdict files live under the
private `gate/` directory. A failed gate startup or check aborts the account
batch before inbox writes, model calls, or cursor advancement.

Set `DaemonOptions.proposerImplementation` to the Proposer's trusted `id`,
`version`, and `kind` (`model` or `program`). With `composeDaemon`, return the
declaration from `prepare`. The reference gate signs that declaration as its
core. When the host supplies no declaration, the gate signs `{ kind: "undeclared" }`.
Only a gate the daemon opens (one with `open`, such as `createInboundGate`) can
sign it. `createDaemon` refuses a declaration with a pre-opened gate; pass `core`
to `openGate` instead.

For CLI composition, give `createCliHost` a `gate` object with `stateDirectory`,
`agentWebId` and `ownerWebId`. The gate verifies that its stored actor and party
match the configured WebIDs when the daemon starts.

- `awp gate init --owner-dir <dir>` creates the actor key and a deny-all reference
  mandate after confirmation. Keep the owner signing key outside the gate
  directory. The executor independently enforces the owner's VC mandate.
- `awp gate pin <card.json> [--default-lifetime-days <days>]` displays the public thumbprints, expiries and notice for
  comparison with the peer through a separate trusted channel. Stop the daemon
  before pinning because the command takes its process lease after confirmation.
  The pin API also takes a per-gate lease and merges each confirmed card into
  the latest trust store. The operator's pins supply the counterparty verification keys.
  Give a positive whole number of days if either key lacks `validUntil`. Each pin
  expires at the earlier of the key's stated expiry and the end of that period,
  counted from the start of the review. Pin older cards again if their stored
  entries lack an expiry. The programmatic option is `defaultLifetimeDays`.
- `awp gate mandate <mandate.jws>` installs the reference mandate after verifying
  its `awp-mandate+jws` proof against the pinned owner key and checking the actor,
  validity and revocation. Stop the daemon first so the command can acquire its
  process lease. The owner signs the file independently with the separately held
  owner key. The command only verifies and installs that signed file. Installing
  the mandate that is already active opens no runtime and records nothing. The
  command first checks that file as startup would (owner proof, actor, the saved
  version floor, revocation and validity window), then prints `Gate mandate already
  active`; a file that no longer passes those checks is refused with its reason.
- `awp gate root <root.json>` accepts a trust root (`{ id, keys: [{ kid, alg:
  "EdDSA", publicJwk }] }`) after showing its thumbprints for out-of-band comparison.
  `awp gate register <register.json>` accepts a register under an accepted root
  (`{ id, root, purpose, claimTypes, operations?, maxHops?, maxAnswerSeconds? }`;
  defaults: three hops, answers reused for at most 3600 seconds, no recipient operations),
  consulted after every earlier register. `awp gate block <party-iri>` adds an own-list
  block, which beats a pin and every register entry. `unroot <root-iri>`,
  `unregister <register-iri>` and `unblock <party-iri>` withdraw them (a root only once no
  register names it). Identifiers with spaces or control characters are rejected before
  anything is shown. Each command shows the effective values (thumbprints, scope, the
  delegating root's current thumbprints, hop limit, answer lifetime, consultation position), confirms without holding a lock, then
  takes the process lease and writes the private `trust-registers.json` (mode 0600) only
  if the change still produces the review the operator confirmed. Nothing a peer or a
  model sends can add a root, a register or a block.
- `awp gate status` displays pinned subjects and thumbprints, ledger integrity,
  verdict counts, interrupted digests, and the configured roots, registers and blocks.
  It reads the last register lookups (`trustLookups`) from the checkpointed gate ledger.
  Each lookup reports a digest of the declared party (the party itself only when a
  verified answer named it), the matching configured block or accepted register, key
  thumbprint, each source asked, what it said and how fresh that answer was, and the
  decision it supported. For each answer, `checkedAt` is when this lookup checked it,
  `fetchedAt` when the register gave it, `issuedAt` when it was signed and `expires` when
  it stops being usable. No message content, unverified sender text,
  statements or key material appear.
  Ask the sender for a new message when a check for that digest was interrupted.
  Identical raw-byte retries reuse their finalized verdicts when the verdict, commit
  record and post-sync confirmation match and the preparation marker is gone. A
  verdict or release receipt is reported only after its files are synced and a
  `suite-gate-authorized` record for it is in the gate ledger. On restart, the gate
  finalizes an interrupted operation as admitted or released only from that
  authorization and complete proof files. Every other interrupted operation is
  recorded as `indeterminate`, and its proof is withdrawn on disk first (the
  verdict's confirmation is deleted and synced, a release receipt is rewritten to
  `checking`), so the refusal survives ledger pruning. A confirmation sync failure
  retains the marker even if the proof files survive cleanup and returns
  `indeterminate`. A failed sync after the marker's removal, or a failed
  authorization write, returns no verdict: the gate stops answering until a restart
  recovers the check as `indeterminate`. These verdicts appear as interrupted
  digests. When startup stops on a mismatched decision (below), status reports it
  as `decisionMismatch`, counts the result's verdict as interrupted rather than
  admitted, and exits 1. A malformed attempt (one that is not an indeterminate refusal
  or stop) is reported as `malformedAttempt` with exit 1; restore the gate directory
  from backup. A ledger that fails verification, is rolled back or cannot be parsed is
  reported as `ledger: { ok: false, problem }` with exit 1 and no verdict counts. After
  any gate-ledger write fails, the gate writes nothing more until a restart. A crash
  that tears the last record block of an RDF segment is recovered at startup: the gate
  cuts the segment at raw block boundaries, verifies the retained chain across every
  archived segment against the saved sequence and hash, and only then replaces the
  segment with exactly the rows through the saved head (an empty segment when the
  saved head is genesis). If that verification fails, the original bytes are left
  untouched and startup stops with "restore the gate directory from backup". A torn
  legacy JSONL segment is never repaired automatically: startup stops with the same
  instruction. The
  reference runtime checks replays across carriers.
- `awp gate resolve-mismatch` is the operator recovery for a gate that refuses to
  start with `Gate decision does not match its attempt`. The serialized gate never
  writes a result and an attempt from different transactions, so treat it as a
  damaged or altered ledger: stop the daemon and keep a copy of the gate directory
  for investigation first. The command prints the attempt and every unfinished result
  (transaction, binding, direction, outcome, reason, message digest, proof type) from
  the checkpointed ledger and asks for confirmation. Before opening the runtime, and
  again under the process lease after recovering any legacy decision journal as startup
  does, it checks that the records are exactly the ones shown, that the attempt is an
  `indeterminate` refusal (inbound) or stop (outbound), that an outbound attempt has a
  replay key, and that every result names the same direction, binding, replay key and,
  for inbound, message digest. Anything else is refused without writing (restore the
  gate directory from backup). Otherwise it withdraws every result's proof on disk,
  records the attempt as the final decision and prints the outcome recorded, for
  example `Gate decision recorded: in refuse indeterminate (<transaction>)`. A retry
  of that message or proposal then returns `result-uncertain`. The command exits 1
  when there is nothing to resolve.

### Trust registers

The pinned trust store is the own list. Every check runs in the reference runtime's key
seam (`gates.webId`), which the runtime calls after decoding the carriage (polling, direct
HTTP and A2A alike) and before it verifies the signature. Each runtime receive has its own
scope; no acceptance outlives it.

- **Blocks** apply to the identities bound to the signing key (a pinned key's subject and
  the party it represents) and to the declared actor and party. On compact JWS the key seam
  refuses a block `source-not-authoritative` before any lookup. After every admitting
  receive, the gate checks the envelope's verified sender and declared party against the own
  list again. The envelope's verification is the one runtime `verification` record over
  exactly the compact message the key seam saw; a credential verified inside the message
  never stands in for it. A signed document's key seam sees only hints, so its envelope
  cannot be tied to one record that way: **while any block is configured, every signed
  document is refused `source-not-authoritative`** (recorded as `blocked` by the own list),
  and so is any signed admission with no single envelope verification. With no block
  configured, a signed document records its pin or register basis when its own verification
  is the sole valid one attributed to the sender and used the key it declared. Compact
  credentials from other actors do not affect that basis. Ambiguous or unpinned sender
  attribution leaves no basis. Refusals here come
  before the daemon imports the delivery or counts its facts, though the reference runtime
  has already processed the message internally.
- **Saved admissions:** after each admission the gate records its basis (`trust-admission`,
  digests only) under that receive's admission receipt, which the saved verdict carries: the
  key thumbprint, the verified actor, the declared party and the pinned party, or the
  register's IRI plus a fingerprint of its scope and root key thumbprints. A later delivery
  that reuses the same message identifiers has its own receipt and never stands in. A retried
  delivery reuses its saved verdict only while its own basis is still retained in the ledger
  (read again on every reuse) and still holds: nothing in it blocked, and the same pin or the
  same register scope and root keys in effect, and for a register basis the actor still
  unpinned (an operator pin, under any key, ends register reuse), its answer unexpired, and its
  key not ended by later signed answers (see "Later answers"), also after a restart. So
  what a register-only sender told the gate is recalled for as long as the register's answer
  lasts, at most `maxAnswerSeconds`. A verdict without a
  receipt, a missing or pruned basis, or a changed one refuses `unknown-key`; the sender must
  send fresh evidence. Fact recall (`facts()`) checks the same retained basis on every call.
- **Register lookups** run only for a compact-JWS message signed by an unpinned key whose
  declared actor is not pinned, not the gate and acts for itself (`onBehalfOf` absent or
  equal to the actor): a register vouches for one party, so the party must sign as itself.
  Only registers configured for the purpose the message declares (an invocation's
  `purpose`, or proposed terms' `purpose`) are asked; a message with no declared purpose
  is never looked up. The trusted `registerFetch` seam of `createInboundGate`/`openGate`
  does the fetch; the normal CLI installs none, so a configured register is unreachable.
- **Verification** uses the reference `verifyFederationChain` at the time the answer
  arrived: every signature from the operator's root key down, expiry, hop order, the
  scoped delegation (the message's purpose and the register's `claimTypes`) and that the
  answer lists the sender's key. An answer may state `nbf` and `exp` on a key; outside that
  window the key verifies nothing. A verified answer that lists no such key, or none usable
  now, refuses `unknown-key`. A route through a register other than the configured one
  refuses `lookup-failed` before scope is interpreted.
- **Order and outcomes (TF-7, TA-9):** no entry moves to the next register. An answer that is
  unreachable, timed out, incomplete or no longer current refuses `lookup-failed` and stops, and
  the engine records its integrity check as `indeterminate`. An answer with a signed statement
  that does not verify refuses `evidence-invalid` and stops, and the check is a `fail`; the
  sender must send a new message once the register is corrected. An answer outside the
  scope refuses `source-not-authoritative`. So does a signed `metadata.answerable.status` of
  `suspended` or `withdrawn` on the party's registration (TF-5; an answer that states no
  status is read as authorized); on a delegation it refuses `status-withdrawn`. The integrity
  check records the same reason. A status counts only within what the register's superiors let it
  answer for (TA-3); outside that it refuses `source-not-authoritative` and ends nothing. No register
  listing the party refuses `source-unknown`. A message refused `lookup-failed` was never received, so the same bytes sent again are
  evaluated again (TA-20). Each call waits at most 5 s (`registerTimeoutMs`), and one deadline
  (8 s, `registerDeadlineMs`) bounds all register calls of a lookup.
- **Caching and budget:** an accepted chain is kept per register, party and key, verified
  again for every message, and reused until the earlier of the register's
  `maxAnswerSeconds` and the chain's signed expiry. A refused chain is never kept. A cached
  chain that no longer verifies gets one fresh fetch. A "no entry" answer is kept per party for one minute. It removes
  every chain cached from that register for the party. A failed fetch is kept
  per party and key, so another key's failed fetch never hides a current chain. Only
  fetches are budgeted, after the cache. Every fetch spends the window's total (default 60
  a minute) and needs room in the party's own count (default 6, `registerLimits`), but the
  party's count grows only for the fetch matching the register and key thumbprint that
  verified the message. Earlier registers that returned no entry spend only the window
  total, as does traffic that merely claims a party, even naming one of its known keys.
  Over budget, nothing is fetched or recorded and the message refuses
  `lookup-failed`; a sender whose current chain is cached goes on to the runtime's
  signature check whatever other traffic claims its identity.
- **Later answers (TA-7):** a signed answer replaces only its own issuer's earlier ones, about the
  same subject and purpose, and only for the kinds of claim it covers. Another register's answer
  about the same party changes nothing. A `suspended` or `withdrawn` status ends every answer
  signed no later than it. Any other answer ends the keys it does not list, in answers signed no
  later than it. When one issuer signs
  several lists at the same second, a key counts only if all of them list it; a withdrawal of the
  same second wins. A saved admission or reply binding ends once no claim is left behind its key,
  whichever key or party was asked about, and also after a restart. A new message needs every kind
  of claim the operator asked of the register, so a cached chain goes with the first claim that
  ends. The signed time decides, not the order of arrival: when a register sends an answer older
  than one the gate has, the gate uses the chain it kept, or refuses the older answer as
  superseded. An answer that only shortens a key's stated window does not shorten earlier uses of
  that key.
- **Room for signed answers:** the gate remembers the answers for 10,000 combinations of issuer,
  subject, purpose and claim (`registerLimits.answers`). Over that it forgets the combination whose
  last answer has the oldest signed time. From then on no cached chain or saved admission that
  rests on an answer signed up to that time is used from memory. Reply bindings follow the same
  cutoff, which the engine gets with each lookup. The register is asked again for the sender's next
  message, and what it then answers decides. So neither the limit nor the order of arrival makes an
  ended key usable from memory.
- **Records (TF-6):** each lookup is recorded in the gate ledger (`trust-lookup`) before
  the gate decision it supports, content-free as described for `awp gate status`. Its path
  has one step for each issuer's verified answer, with the times that issuer signed, and a
  refusal ends at the issuer where it stopped. When the party's own statement decided, it has a
  separate step after the registration, which names the party by digest. An
  accepted lookup is recorded only when the runtime verified the message with that key, or when
  it brought a signed answer that ends, or may end, an earlier key;
  block records have their own window (default 120 a minute).
- **Resolver:** the gate always passes a trust resolver backed by operator pins and blocks.
  A register's answer makes the party it named a source only within the receive that looked it
  up, and only when the purpose the engine relies on the claim for (an agreement's purpose
  before the message's own) is the register's `purpose` and the kind of claim is one of its
  `claimTypes`, exactly as written. The operator's own source rules answer first. An entry
  for that source and kind stands even when it refuses the claim. A question with no purpose,
  an expired answer, one that a later signed answer ended for that kind of claim, or a chain
  through a blocked root or register accepts nothing. The register says what kinds of claim
  the party may state, not about whom. Under the same conditions the engine can use the
  register's key to verify a statement the verified sender signs itself. The sender must be
  the issuer and any named subject, and must sign with the key that verified the message. A
  register acceptance answers a recipient question only within its receive and for the
  operations the operator listed (`operations`), never for a registered role. Outbound, an
  intent with a task that is not a reply to the verified sender, to a party neither pinned
  nor so accepted, resolves `no-route`, which the reference outbound gate records as
  `indeterminate` with reason `lookup-failed`; a blocked recipient fails `not-authorised`.
  Intents without a task and replies to the verified sender pass as before.

A register-only sender's invocation is admitted, and the runtime can answer it: the reply is
bound to the key the register lookup verified for that sender in that conversation. The
binding ends when the register's answer or the key expires, when later signed answers end the
key (see "Later answers"), or when the gate restarts, and it covers no other conversation. A saved
reply that never left waits until its sender delivers a message in that conversation again. The document path (`resolveDeclared`) reads the kid, sender,
party and purpose the unverified document declares, so blocks and register lookups apply
there as they do to compact JWS, before the runtime processes the message. `awp gate status` counts verdicts as the live gate
would reuse them under the current configuration.

Refused content stays outside the inbox, models and suite audit. The reference
ledger records the decision locally. Plain human mail and chat remain available
for triage and can reach the Proposer when the owner flags a thread. They supply
no admitted evidence. Pod inbox identity stays `unverified` because the channel
handle is an observation. Reference-generated replies stay in the local runtime
outbox. Suite send halves accept only messages explicitly released for a proposal.

## Outbound gate

Supply `outbound: { handlers, plan }` to `createInboundGate`. The trusted host maps a
proposal to a reference plan in an established conversation and binds the exact
action, recipient and terms. Keep the mapping deterministic across retries and
ignore the draft's preview and terms digest. A missing mapping or the deny-all
reference mandate prevents new releases. The gate holds `ask-principal` actions
without granting approval.

The reference mandate also decides which signed statements a release may pass on. When no
rule covers a statement, the gate refuses the release with `not-authorised`. Add a
`distribute` permission for the statement's identifier, its claim type or the operation
that sends it, with constraints on the recipient and the purpose. Put it in
`withApproval` when the owner has to agree each time.

### Free-text replies

Free-text replies are **off by default**. The operation exists only when the host
composition supplies `outbound.reply`; no shipped composition does. Leave it off until
the reference engine can treat an answer to the peer's own request as clear
(sst-ans.293). The projector checks the binding's prose limits before signing when
the host supplies the mapping below (see Limits).

`outbound.reply(proposal)` is the explicit free-text reply operation (UNS-13a). It
returns `{ inReplyTo, text, action, recipient? }` for a draft that answers one peer
request in the draft's conversation, or `undefined`. Only a draft that `plan` does not
map can become a prose reply; a draft both return is refused with
`unsupported-operation`. The host never supplies the content part, its digest, the
deliver body or the intent. The gate builds them:

- the recipient is the conversation's peer party, and that peer's actor must still be
  pinned in the gate's trust store. A `recipient` from the host must match it.
  Otherwise the release is refused with `not-authorised`.
- the digest is the one the gate recorded when it admitted `inReplyTo` in the same
  conversation. A message the gate never admitted there is refused with
  `protocol-violation`. On restart, the gate restores the digest from a confirmed
  verdict whose retained trust basis still holds. Admitted verdicts written before
  this change carry no digest, so they cannot be answered in prose.
- empty text is `malformed`, and text over 32,768 UTF-8 bytes is `bounds-exceeded`,
  before the reference runtime is called. The answered operation's content profile
  must set `proseReply`; its `maxBytes` is enforced by the runtime.
- the approval preview carries the text up to three times (gate summary, signed
  payload, human text). Before anything is signed, the gate refuses as `malformed` any
  raw text, checked before JSON escaping, that the preview would
  reject (control characters such as NUL or CR, line separators, invisible or layout
  characters, any preview heading such as `What the recipient sees:`; executor
  `assertPreviewableText`), and text whose worst-case preview would exceed the proposal record's
  16,384-character limit, with 4,096 characters kept for everything else, as
  `bounds-exceeded`. A refused draft leaves the request answerable by a corrected one.
- the intent names the draft's operation, target and purpose, the host's reference
  action, and `{ inReplyTo, contentDigest }`, so the reference action digest covers
  the exact text.

The release then follows the same receipt, ledger and recovery path as any other
effect. The signed payload carries one `text/plain` part, `authorship:
model-output` and `inReplyTo`; the gate checks that shape on render and in
`verifyOwn`, and refuses any other content or authorship. `verifyOwn` also rechecks
the signed audience against the conversation's currently pinned peer, so a sealed
reply cannot be dispatched after the operator unpins that peer. The gate summary adds
`inReplyTo` and the exact signed `text`. The executor requires a verified owner
approval for any payload that carries model-written free text (`authorship` or
`content`), even when the mandate grants the send autonomously, and that approval
binds the preview and the compact JWS, so it covers the exact text. A changed draft
for the same proposal is refused with `proposal-conflict`; a second reply to an
answered request is refused by the runtime.

Limits. The reference gate holds a prose reply for the owner's answer when its mandate
asks the owner for the action. The daemon has no way to give the gate that answer, so it
refuses the release with `ask-principal`. The gate stops or asks (`context-not-clear`)
whenever a task-context item lacks terms that permit distributing it to the
recipient. The one exception is the request being answered, when it carried no terms
of its own and the reply goes back to the party that sent it.
Pass `prose: (p) => mapping.reply?.(p)?.text` to
`createDaemonOutboxProjector`, using the same deterministic mapping as the gate.
Non-string text and text with a lone surrogate are refused as `malformed`. Before
signing, the projector asks the binding's optional `carriesProse(text)`. If it throws,
the draft is refused as `malformed`. A false result is `bounds-exceeded`. A corrected
draft can still answer the same request. The check counts only the text
as rendered and fixed attribution, prefix and footer words. It covers the 256-byte
bindings (Bluesky, iMessage, Mastodon, SMS and Telegram), Discord's 2,000-character
content, Slack's 3,000-character section, Teams' wire cap, and Discord and Teams'
refused control and format characters.

A true result does not promise the full message will fit. The party, identifiers,
summary and signed envelope are checked only after signing. They can still exceed
a binding's limit then, leaving the request answered. In particular, a short draft
can pass the minimum check on a 256-byte binding even though a full prose reply
does not fit. Bindings without this method retain their existing render checks.

Pass `gate.verifyOwn` as the `verify` option of **every** send half. It checks the
actor signature and requires the exact compact JWS in the gate's durable record
and reference outbox for the expected proposal and conversation under the active
mandate. The projector and executor supply that context from the proposal being
processed. Preserve it through any send binding wrapper. Pass the executor's
`expected` context to the channel's `send.validate(wire, renderable, expected)`
when implementing the trusted validator that binds all intent terms and the
destination account to the wire. Forward the channel's `send.preview` in the
same wrapper. Forward `send.carriesProse` too when the binding provides it.

```ts
const mapping = { handlers, plan, reply };
const gate = createInboundGate({
  directory: join(stateDirectory, "gate"),
  admission: { taskId, reliance, handlers },
  outbound: mapping,
});
// Configure every send half used by bindings with verify: gate.verifyOwn.
// Configure createExecutor with summarize: summarizeGateDecision.
const project: DaemonOptions["project"] = (proposal, sign) =>
  createDaemonOutboxProjector({
    bindings,
    accounts: outboundAccountsByBinding,
    sign,
    prose: (p) => mapping.reply?.(p)?.text,
  })(proposal);
// Host's idempotent write to the store behind the executor's `proposals`.
const enqueue: DaemonOptions["enqueue"] = (entry) => persistOutboxEntry(entry);
// Supply gate, project and enqueue to createDaemon or composeDaemon.
```

The projector can use the daemon's `sign` callback or be configured with
`sign: gate.release`. Both pass through the leased gate and write the linked
decision before returning the release for rendering. Never store the entry in `project`: the
daemon can still refuse it. It passes the checked entry to `enqueue` after the proposal and
its audit record are published. A pass retried after that doesn't check it again, because the
outbox may already hold it; the executor checks every send. If a host's `project` stored
entries for an earlier version of the daemon, clear those without a `proposal` audit record
before upgrading: the executor sends whatever its outbox holds. `createDaemonOutboxProjector` uses the executor's projector
with `summarizeGateDecision`. The approval text starts with the gate's one-line
summary under `What the gate decided:`, followed by the channel's exact wire preview,
which starts with the provider-side destination the wire names (Matrix room, Teams chat,
Discord channel, Mastodon instance, A2A/MCP endpoint) under `Where it is sent:`. The gate
summary names the recipient agent; this section names where the provider delivers it.
The summary shows the message kind and available operation, recipient actor, purpose,
and content digests from the signed payload. A different claimed party appears as
`onBehalfOf`. Every summary field comes from the compact JWS payload, never from the
unsigned message copy. If the gate cannot summarize the signed release, the release
records a `malformed` refusal and nothing is offered for approval. `approvalRule`,
when present, is unsigned host metadata bound by the
approval digest. Full terms appear in the signed-message portion of channels that
carry it. Footer-only channels such as Mastodon still show the gate's summary.
For a structured message with an authorship mark, the summary adds `authoredBy: "model"`.
The mark must name the sender's represented party. The executor still requires the
owner's verified approval of that text.
The daemon refuses any projection, including one from a host's own projector, whose content the
executor would not send. It asks the executor instance (`executor.checkEntry(entry, release)`),
so the check uses the bindings, summary and account records that executor sends with, not a
copy. The mandate, limits, validity and account settings are left to each send. A preview that
is not exactly the text the executor will require is refused with `preview-mismatch`; an entry for another envelope, wire or binding with `wire-mismatch`; an
account whose owner record is for another kind with `account-record-unavailable`. A record that
is missing or can't be read refuses nothing here; the executor holds the send until it fits. An
entry for another account of the same kind passes unless the binding's `validate` compares the
account; the shipped send halves compare it when they transmit.
The approval digest binds the entire preview, account, wire and
intent. The daemon verifies that digest before publishing the pending proposal. A
typed refusal is cached and audited with the
proposal reference, and the daemon skips outbox and pending proposal publication
for that refusal. Confirmed gate releases reuse their original wire while the
same mandate is active. A changed mandate preserves the sealed receipt and
refuses retry with `mandate-invalid`. Queued envelopes released under a different
mandate fail verification. An interrupted release without a completed receipt
requires a new proposal. The gate checkpoints the release attempt before signing,
so a crash between signing and the authorized receipt leaves an `indeterminate` stop
in the gate ledger and a `checking` receipt on disk.

Older entries with a wire-only preview, an outdated gate summary or a channel preview
from before the destination section are refused with `preview-mismatch` (Discord:
`wire-mismatch`) before provider lookup, and are never sent under the old digest. Any `attempting` or `uncertain` transmission
record remains unresolved. Establish whether the old attempt delivered before
re-proposing the same action. Use a new proposal ID and ask the owner to approve its
new digest. Existing transmission records retain the terms digest for their original
proposal ID.

The reference mandate controls release and sealing. The executor independently
checks the VC mandate, HALT, approval and limits before delivery. **Known
deviation** for outbound check 5. The executor decides approval and limits after
the gate seals the message and records those verdicts in agent-audit. The
`gate-decision` links the gate outcome to its reference ledger head. The gate
ledger holds no per-release record of the approval and limits verdicts. It covers
them only through the record anchor receipts that witness the suite audit head at
heartbeat and shutdown, and only when the host routes the executor's audit into
that same ledger.

### A2A and MCP send carriage

The executor-only `@jeswr/agent-channels/a2a/send` and `…/mcp/send` halves carry a
gate-released compact JWS to a peer's A2A endpoint or a remote MCP tool server. Nothing
sends over A2A or MCP by default. The daemon does not build them itself: the layer lint
keeps send subpaths executor-only, so daemon source cannot import them, and the
executor (with its bindings, accounts and token provider) is composed by the operator's
trusted preload, the same place every other send half is configured. That preload adds
them explicitly, with endpoints from operator configuration only.
`test/carriage-send-e2e.test.ts`, the one daemon file the lint lets import these two
subpaths, is the reference composition: gate release, the real projector, executor
transmit over loopback, reply intake and the gate's verdict, for both bindings.

```ts
import { createA2aSend } from "@jeswr/agent-channels/a2a/send";
import { createMcpSend } from "@jeswr/agent-channels/mcp/send";
import { createCarriageReplies } from "@jeswr/app-agent-daemon";

const replies = createCarriageReplies(gate);
const a2a = createA2aSend({
  account,
  verify: gate.verifyOwn,
  receiveReply: replies.a2a,
  peers: [{ actor: "https://peer.example/#agent", endpoint: "https://peer.example/a2a" }],
});
const mcp = createMcpSend({
  // TokenProvider.send must return { access: "send", accessToken, resource } with resource
  // equal to the pinned endpoint; any other grant is refused before any request (TR-7).
  account: toolAccount,
  verify: gate.verifyOwn,
  receiveReply: replies.mcp,
  peer: { actor: "https://tools.example/#agent", endpoint: "https://tools.example/mcp" },
});
// Register them as executor bindings, for example "a2a" and "mcp-http".
```

The peer is chosen by the signed `to.actor`; content, agent cards and responses never
supply an endpoint. The transport cancels a response past its byte bound (64 KiB by
default). The approval preview shows the pinned endpoint first (`Where it is sent:`),
then the signed message, so the owner approves where it goes and exactly what is sent.
HTTP status, A2A task state and MCP `isError` carry no verdict (TR-8).
`createCarriageReplies` passes a response that declares a signed copy to
`gate.receiveCarriage` as `a2a-result` or `mcp-result` carriage, with
`replyTo` set to the sent message ID. The gate's runtime admits it only if it is signed
by the peer, its signed `inReplyTo` names that sent outbox message, it stays in the same
conversation, and it comes from the sent message's recipient (TR-4); otherwise it is
refused (`wrong-audience`, `bad-signature`, `not-authorised` for an MCP result naming
another server's token, or `malformed`). The MCP intake checks that against the resource
the send grant was issued for (`sent.resource`); without one, the response is not a
reply. A response without a signed copy, such as a peer gate's unsigned receipt, is never
treated as a reply and never reaches the gate. Only an admitted reply counts as a reply.
The executor records the send as accepted when a reply is admitted or when a 2xx body is
a structurally valid JSON-RPC result for the sent ID (an A2A message or task
acknowledgement, or a completed MCP tool result with a `content` array and `isError`
absent or `false`), and as uncertain otherwise, including a 2xx JSON-RPC error or an
empty or partial result.

The reference bindings make no idempotency guarantee, so neither send half offers
lookup or idempotent resend: an unresolved attempt stays uncertain for the operator,
and a retry resends identical bytes under the same message ID. In the cloud host, list
the remote MCP binding as `mcp-http`; `mcp` stays reserved for local subprocess tools
and is refused there.

### Verify the linked audit ledgers

Every completed check and release leaves a body-free decision in the reference
ledger. The daemon checkpoints the raw delivery or proposal digest before calling
the reference runtime. It records the outcome and its digest in the gate ledger
before publishing the verdict or release receipt. The digest covers the raw
delivery for inbound decisions, the compact JWS for releases, and the proposal
for stops and approval holds. Every check or release that can publish a verdict
or receipt writes its attempt record first, including channel failures, plain
observations and parity refusals. On restart, the gate replays a result that
publishes no proof, or one whose proof is complete and authorized. An interrupted
call without such a result is recorded as indeterminate, after its proof is
withdrawn.
Startup verifies the suite's retained decision links and pruning checkpoints
against the recovered gate ledger. Startup and account processing reconcile
missing suite decisions from that verified progress before new model calls or
sends. A retry of a decision uses the same audit ID, derived from the reference
sequence and hash.
The heartbeat and shutdown seal each changed suite head with an EdDSA receipt.
The suite writes the local anchor before the gate persists its witness. If a
crash interrupts that sequence, startup checks the signature and witnesses the
anchor's exact head before dispatch. Startup rejects WebIDs that would put a
signed receipt over the 4 KiB limit.

Run `awp audit --ledger <events.jsonl>` against the local audit file with the paired
gate configured. The offline command checks both chains, looks up decision links,
verifies retained anchor signatures and requires a matching witness for each
retained anchor. It requires both the latest witnessed head and its anchor in
the suite ledger. A valid retention checkpoint can cover older witnesses.
Truncation of the unwitnessed tail after the latest witness cannot be detected.

## Runtime memory

Supply `DaemonOptions.memory` from the trusted host factory. The daemon uses it
for the Proposer's `memory_recall` tool. Supply `pod` and `instructions` in
`proposerContext`. Workspace initialization installs owner-only WAC ACLs on
`agent/memory/` and `agent/memory/pending/` before writing content. It replaces
existing ACLs on both containers and sets the owner-only default inherited by
descendants that lack their own ACL.

```ts
const gate = createInboundGate({
  directory: join(stateDirectory, "gate"),
  admission: { taskId, reliance, handlers },
});
const memory = createRuntimeMemory({
  facts: gate.facts,
  owner: ownerMemory,
  purpose,
});
```

The factory passes both `gate` and `memory` to the daemon. `gate.facts` reads
the reference runtime opened under the daemon's lease. The optional `admission`
configuration gives the runtime a trusted task ID, reliance rules and operation
handlers for evidence-bearing messages. The reference trust store supplies issuer
pins and source authority rules. Gate recall selects the latest eligible revision of
each statement ID whose delivery has a confirmed `admitted` verdict and a committed
decision. A successor can supersede an earlier fact only after its own admission
commits. This applies both live and after reopening the same gate directory with the
same task configuration.

Construct `ownerMemory` with `createAgentMemory`, using the authenticated
workspace storage and a mandate loader that verifies owner, revocation, signed
memory scope and purpose policy. Select the purpose IRI in the host. The tool
treats the model query as a case-insensitive substring of admitted fact fields or
owner assertion terms. Results are ordered by time and ID and default to 20 items
and 64 KiB of JSON. Superseded facts with confirmed admissions, facts with an
absent or different admitted purpose, and facts subject to the interaction-only
default terms all contribute to the withheld count independently of the query.
For a derived fact, recall checks inherited terms and the exact recorded input
revisions recursively. A withheld or unavailable input also withholds the
derived fact.
Reopening preserves an absent admitted purpose. Returned facts carry their
recorded purpose, supplier terms and other provenance.
Owner recall verifies the stored, unexpired owner-signed approval against the
exact TriG bytes and destination and validates the resource against the promotion
SHACL shapes. It skips resources that fail either check. Owner memory results
carry the four permitted graphs as RDF/JS quads and nanopublication metadata.

### Owner-approved memory writes

`createRememberApprovals({ directory, ownerWebId, approvals, memory })` connects staged
`remember` proposals to signed owner approvals. Pass its `queueApproval` to
`createAgentMemory`, and pass `{ settle }` as `DaemonOptions.remember`.
`directory` is a private local directory (for example
`<stateDirectory>/memory-approvals`); each queued proposal is kept there, by ID, with
its target and terms digest, so pending proposals survive a restart. A requeue under
different terms is refused.

`approvals` is the executor's verifying approval store, extended to return each
approval's signed `document`. It must verify owner WebID assertionMethod proofs with
`verifyApproval`; parsing alone grants nothing. `settle` asks it for approvals of
each pending proposal's exact terms digest and also checks the returned proposal,
digest and expiry itself. It does not compare the text the owner was shown (`shownDigest`), so a
host that offers these requests for approval must show the staged document itself. Then it calls `approveRemember`, which verifies the signed
document again against the staged bytes and destination before it writes. Outcomes:

- `approved`: the fact was written to its target.
- `denied`: a verified denial is final. Nothing is written, and the proposal leaves
  the queue.
- `pending`: no verified approval for those terms exists yet, or the owner refused this address
  (`settle({ refused })`), in which case no approval is used up on it.
- `failed`: `approval-unavailable` (the store failed), `approval-refused` (memory
  refused the document, which is never offered for that proposal again),
  `approval-replayed` (only approvals already consumed were found),
  `approval-history-full` (the record has consumed 64 approvals and accepts no
  replacement),
  `memory-write-failed` (the write failed or was interrupted), `stopped` (the stop
  fence refused the write), `state-write-failed` (a local record could not be
  written) or `unexpected-target` (memory reported another target).
- `invalid`: a local record that is unreadable or stored under another proposal's
  name. It is quarantined: never offered to memory, not listed as pending, and
  reported on every pass. The other records still settle.

A verified denial of a proposal's exact terms wins in every state, including after an
earlier attempt consumed an approval; the denial and every consumed approval are kept
in the record. Settlement looks for a denial again after recording the consumed
approval, right before the stop fence and the memory write. A denial this process has
seen is latched: the record is never promoted, and writing `denied` is retried first,
even if that write failed and the denial has since disappeared. The latch lives in the
process; across a restart a durable `denied` record, a still-visible denial or the built-in
host's list of refused memories (below) holds. The consumed-approval history is never truncated. An approval is consumed before memory is written, so it can never
settle a second proposal. An interrupted promotion retries the approval it consumed
while that approval is still verified; `approveRemember` is idempotent, so a target
already created or promoted is completed (evidence written, pending copy removed)
rather than written twice. Once that approval has expired or gone, only a fresh,
unconsumed approval of the same terms can complete it. The daemon settles on every
maintenance pass (startup and every 30 seconds) under the process lease, skips while
the agent is stopped, and passes `proceed`, which re-reads the executor status right
before each memory write. Two windows remain: `approveRemember` reads, validates and
writes the fact with no hook for a fence between its read and its first pod write, and
`executor.status()` reads the mandate after it checks controls, so a Halt or a denial
that lands inside either call is not seen until the next record. A promotion that
finished on the pod after its approval expired, and whose local `approved` record was
not written, asks the owner again; the daemon does not read memory to detect it. Memory outcomes never fence outbound effects: failed and
quarantined records are logged as a count, without record content.

The owner decides in the suite's Agent app: Approvals and Chat list `memory/pending/`, and
the Memory page lists `memory/`. The app takes the addresses, the signed terms and the
reading of a memory from `@jeswr/agent-memory/contract`, as this daemon does, and offers
Approve only when it shows everything the stored file says. `test/setup-css.test.ts` runs the
app's own code (`test/suite-app.ts`) against a real Community Solid Server and this daemon:
approving, giving permission to use a memory, recalling it and forgetting it.

Forget first signs a refusal of the memory, because its approval would still be valid in anyone's
copy of the files. The refusal covers the memory's address, whatever is written there, so an app
that changes the words before Forget can't put the approved ones back afterwards. Then it deletes, in this order: a leftover pending copy, the approvals in the pod that name it,
the memory (only in the version the owner saw) and its approval evidence. Settlement keeps a
fact only from the pending copy, under an approval it finds in the pod, so neither a later pass
nor a restart brings a forgotten memory back. A retry of an interrupted promotion that has already
read the pending copy when the owner presses Forget can still write it, but it isn't recalled.

The built-in host keeps every verified refusal of a memory in `memory-approvals/refused.json`
(`src/refused.ts`), by address and by terms, and never drops one. A list from an earlier version,
which has only terms, is still read. It reads the pod's refusals before each settlement pass and
each recall, and recalls nothing when the pod, the owner's keys or the file can't be read. So
putting a forgotten memory back, in any version, does nothing, even after its refusal is deleted
from the pod. A file over 256 KB in `approvals/` is not a decision and is skipped.
There are three limits. A refusal deleted before this computer saw it, for example while the agent
was off, is not known here. And a new installation starts with an empty list, so it knows only the
refusals that are still in the pod. Last, a refusal is about one memory, not about its words. If
another app hides an approved memory and leaves a copy of the same words somewhere else, deleting
the copy doesn't refuse the approved one: when that app puts it back, it is listed under Memory
again, where Forget ends it for good.

#### The owner's `/remember` command

`createRememberCommand({ memory, ownerWebId })` returns `handle(turn)`, the DESIGN §7
path by which an owner's typed `/remember <fact>` becomes a pending `remember`
proposal. `turn` is `{ url, author, text }`: the conversation turn's resource URL, the
writer the host verified (never a value read from the turn's own content) and its
text. `handle`:

- returns `undefined` unless `author` is exactly `ownerWebId` and `text` starts with
  `/remember` followed by whitespace or the end of the text (no leading space;
  `/rememberance` is not the command);
- rejects, writing nothing, when no visible character follows the command (whitespace,
  zero-width and other format characters do not count); when the fact holds characters a
  reader can't see but a model can: controls other than tab, carriage return and line feed,
  bidirectional overrides and isolates, zero-width and tag characters, lone surrogates and
  extra variation selectors (joiners and direction marks are allowed); or when the trimmed fact is longer than
  `MAX_REMEMBER_FACT_LENGTH` (300) code points, the limit `@jeswr/pkg-memory` puts on the
  origin quote, which is the whole fact;
- otherwise calls `memory.proposeRemember` with a `preference` fact
  (`propertyID: "note"`, the trimmed text after the command), category
  `pd:Preference` (the default recall scope) and origin
  `{ kind: "owner-conversation", source: turn.url, quote: <the same text> }`, so the
  nanopublication is `pkg:SelfReportedExplicit`. The proposal is staged in
  `memory/pending/` and queued through `createAgentMemory`'s `queueApproval`; it is
  promoted only by the settlement above;
- returns the first proposal for a repeated turn URL, including a concurrent one,
  and rejects the same URL with different text. The record lives in the process and
  keeps the most recent `maxTurns` settled URLs (default 1024; a proposal still in
  flight is never evicted): across a restart the host must not hand the same turn over
  again (keep a checkpoint, as ingest does).

Failures. `createAgentMemory` writes the pending resource first and then calls
`queueApproval`, with no rollback. `handle` passes no `idempotencyKey`, so the file name
is random: a queue failure leaves a staged resource that no queue record points at, and
a retry of the turn would stage a second one. (A keyed call, as the daemon's
conversation watcher makes, finds the resource it staged before instead.) Build the memory with `queueApproval: guardRememberQueue(queue)`: the guard
turns a queue rejection into a `RememberNotQueuedError` whose `pending` names the staged
resource (`proposal` is the full proposal, `cause` the queue's error). `handle` keeps that
rejection, so a repeat of the turn rejects with the same error and stages nothing; the
host queues the named proposal again or deletes the resource. Any other failure is
forgotten so the host can retry the turn. Without the guard a queue failure is not
recognised and a retry stages a second pending resource.

`ownerWebId` must be the value `createAgentMemory` was built with. Memory does not expose
its owner, so the command cannot check: a host that passed two different values would
gate on one identity and write `pkg:SelfReportedExplicit` claims about the other. Build
both from one configuration field.

Only the host calls `handle`, with turns it read from the owner's conversation. Model
output, tool arguments and inbound messages must never reach it.

The daemon's conversation watcher ([Owner conversations](#owner-conversations-a-018))
answers `/remember` turns itself rather than through `handle`, because it keeps its own
per-turn replay record. It uses the same helpers from `src/remember-command.ts`: `checkRememberFact` for the
checks above (a refused fact gets a reply saying why, and nothing is staged) and
`rememberClaim` for the claim (`propertyID: "note"`), adding the owner turn's result key
as `idempotencyKey`. `awp run` builds this memory in `src/builtin-host.ts`. It does not
make the one-time `importCommunicationRules` call (idempotent, restart- and concurrency-safe in
`@jeswr/agent-memory`), because it has no rules file to import.

## Owner conversations (A-018)

The suite's conversation view writes owner turns as numbered, immutable resources
(`agent/conversations/<id>/<n>.ttl`, created with `If-None-Match: *`). When the gateway
offers `proposer.converse` (as `createGateway` does), the daemon answers them in its main
loop, after the account passes and before the outbox runs, under the same lease and gate
ordering as channel ingest. The notification subscription includes `conversations/`; a
change notified there ends the loop's pause. Solid container notifications cover membership
only, so a new conversation wakes the loop at once, but a follow-up turn in an existing
conversation changes `conversations/<id>/`, not `conversations/`. So the loop also lists the
conversations in use (at most three): every 2 seconds until two minutes after the last turn, every
5 seconds until ten minutes, and after that only with the ordinary pass (at most 30 seconds). A
listing that shows a new turn starts an ordinary pass, with every check below.

- **Which turns.** Only turns stored at their own URL in their own conversation inside the
  owner-only workspace, attributed to the owner WebID in the `owner` role, are answered.
  Agent turns count as context only when attributed to the agent WebID in the `agent` role.
  Every other record (another attribution, a role it may not take, a moved or malformed
  resource) is neither context nor answered. A conversation is answered when its newest kept
  turn is an owner turn.
- **Authority.** Turn text is a request to the model, never authority. The model gets the
  last 20 kept turns (earlier ones cut to 2,000 characters) through `proposer.converse`,
  which has the Proposer's tools (`pod_read`, `pod_search`, `memory_recall`, `propose`) plus
  a `reply` tool. Its proposals take exactly the channel path: gate release, projection,
  preview and terms checks, refusal decisions, publication under `proposals/` and audit.
  An `ingest` audit record names the owner turn's digest and the conversation, by digest
  (`urn:sha256:…` of its URL) as channel threads are, so a shared audit trail does not
  reveal conversation ids.
- **Pictures and files.** An owner turn may name up to five files in its conversation's own
  `files/` folder. Only that folder is read, whatever address the turn gives, and what a file is
  comes from its bytes: a picture (up to 3.5 MB), a PDF or a text file (up to 10 MB). One answer
  takes at most 10 files and 15 MB, the newest message's first. The model is told of any of the
  newest message's files it couldn't be given. A provider may refuse a request because of a file
  that looks sound. The next attempt then leaves out the files of earlier messages, and the one
  after that the newest message's too, so that the owner hears that they couldn't be opened. Files
  left out this way aren't sent again until the daemon restarts. When a whole window of attempts
  fails for another reason, such as running out of time, the last attempt of each later window goes
  without files. A daemon from before this feature ignores a message with files.
- **Progress.** While the model works, `agent/progress.ttl` names the owner turn being answered,
  what the agent is doing (`looking`, `remembering`, `proposing` or `writing`) and, with an
  Anthropic model, the reply as far as it is written. It is rewritten at most once a second, only
  while the agent isn't stopped, and emptied when the turn is written, when the attempt fails and
  when the daemon starts. A write is given up after five seconds, and emptying it is tried again
  on the next pass. Nothing reads it but the owner's app.
- **Reply.** One agent turn per owner turn, written at the next free number with
  `refersToProposal` listing the published (not refused) proposals. A model failure writes
  no turn and no cached result; its call counters are audited, and the turn is retried at
  most three times in a five-minute window. Once those attempts are spent, a
  `conversation` audit record (`status: not-sent`, `reason: retry-budget-exhausted`)
  records the give-up; five minutes after the first failure the budget is renewed and the
  turn is tried again, for at most four windows (twelve model calls); after that the turn
  is left until a new owner turn or a restart. Calls whose output fails validation are
  audited before the error is raised. A give-up in a later window repeats the same record
  id, which the audit treats as a replay.
- **Failure isolation.** A failure in one conversation (a pod read, a publication
  invariant, a malformed name) is logged, counted against that turn's three attempts (or,
  before a turn is known, the conversation listing's, also renewed after five minutes) and
  does not stop the pass or the outbox that follows it. Audit and gate failures (gate
  release, its audit record, the projection that signs, a projection whose terms differ
  from the released proposal) still end the session.
- **Polling cost.** The result cache is checked before any context turn is read. A
  conversation with nothing left to do is remembered with its newest turn number and its
  container's modified time: while the listing shows the same time (trusted only when it
  was at least 2 seconds old when seen), it is skipped without a request, for up to five
  minutes; otherwise its turns are listed, and read only if a new one appeared. A change
  notification or resync stops trusting the remembered time. A newest turn that read as
  missing or malformed is not remembered, so it is read again. At most 32 conversations are
  listed per pass: never-seen ones first, then changed ones (newest first), then the rest,
  least recently checked first, so on a server whose listings give no modified times every
  conversation is still listed within a few passes.
- **Idempotency.** The reply is cached with the proposal result (`ProposalResults`, keyed
  by the owner turn's URL and digest) before any proposal, audit record or turn escapes, and
  marked written afterwards, so a crash replays without a second model call. A 412 on the
  numbered name re-lists the conversation, as the suite's `appendOwnerTurn` does.
  `/remember` passes the same key to `proposeRemember` as its idempotency key, so a crash
  between staging and caching the result finds the staged memory on replay instead of
  staging a second one. If a newer
  owner turn appeared meanwhile, the stale reply is not written (its proposals stay in the
  approvals queue) and the newer turn is answered on the next pass with the older one as
  context.
- **Halt.** Nothing is answered while the executor reports `stopped`, and the status is
  checked again after the model returns (before any proposal is released) and right before
  each turn is written.
- **Commands.** `/remember <text>` makes no model call. It applies the `/remember`
  command's checks (`checkRememberFact`: something visible, no control or bidirectional
  override characters, at most 300 code points) and replies with the reason when one
  fails. Otherwise it stages the command's claim (`rememberClaim`: a `preference` fact with
  `propertyID: "note"`, `pd:Preference`, origin `owner-conversation` quoting the fact)
  through `DaemonOptions.conversationMemory.proposeRemember`, whose `queueApproval` should
  be the `createRememberApprovals` queue above, and replies that it awaits approval.
  Without `conversationMemory` it replies that memory is not set up. `/propose <text>` tells the model
  a proposal is expected. `/stop` is not answered: the suite signs the Halt itself.

### Questions answered at a set time

The owner can have a question of theirs answered again by itself, on chosen days at a chosen time.
The app keeps these in `agent/conversations/repeats.ttl` (`repeatsIn` in `@jeswr/agent-model`), at
most one for each conversation and 20 in all. After every pass over the conversations, so at most
about 30 seconds late, the daemon answers the first one whose time has come. If there are more, the
next pass follows at once, so that what the owner writes meanwhile doesn't wait for all of them.

- **Which.** Only entries attributed to the owner, about an owner turn in that conversation, which is
  read and checked as any other. `/stop`, `/remember` and `/propose` are never repeated.
- **When.** On its own time zone's clock (`dueTime`). A daemon that wasn't running then answers later
  the same day, and never for days before.
- **What.** The model gets that question alone, with its files, as if asked now, and is told that the
  owner may not be there. The rest is the ordinary path: the daily limit, the same tools, approval of
  every proposal, the audit trail and the same failure budget.
- **Once.** The answer is kept under the question and its due time before anything escapes, and so is
  the turn name it is about to take. A restart or a lost response therefore neither asks the model
  again nor writes twice.
- **Order.** It is appended as an ordinary agent turn, and only when no message of the owner's still
  waits for an answer, because the turn would pass for that answer. Nothing is asked or written once
  the agent is stopped, or the question or its conversation is gone.

## Stop and resume

The settings button and status menu write an owner-signed Halt to `agent/control/`.
The executor refuses every queued action on the next notification or reconciliation
pass (at most 30 seconds by default). Revoking the current permission also refuses
all actions. These checks run again before every send, including after token waits.

`awp halt` atomically writes and fsyncs a mode-0600 `HALT` without taking a lock,
so a crashed Resume lock holder cannot prevent a new stop. It uses the host's configured private state directory
(on macOS, use `~/Library/Application Support/jeswr-agent`). Its presence overrides
every signed Resume, and the executor checks it on every gate pass. Heartbeats
continue every 60 seconds and report `running`, `paused` (no current valid permission),
or `stopped` (signed Halt or local HALT). The UI accepts heartbeat state for two minutes;
an active signed Halt continues to show Stopped even if the daemon is offline.
When the daemon reports a stop with no signed Halt behind it (a local `awp halt`),
the UI also offers Resume, which signs an owner Resume only after you type RESUME.
The heartbeat state only decides whether the button is shown; it is never authority.

`HALT` records its stop time (`halted <ISO time>`). The executor checks it before
each dispatch, but the check and the send are not one atomic step across processes:
a send that has already passed its final check can still go out after `awp halt`
writes the file. A local stop guarantees that no new dispatch starts after it is
visible, not that an in-flight send is recalled.

To resume, confirm Resume in the UI, then run `awp resume` on the agent's computer
if HALT exists. The host must supply `createCliHost({ resumeAuthority: {
ownerWebId, controls } })`, using the executor's **owner-proof-verifying** control
adapter. The command removes HALT only after a current verified Resume newer than
the stop time recorded in the file (and its modification time), with no newer Halt,
and fsyncs the directory. Authorisation is checked again while holding `halt.lock`,
and a HALT without a readable recorded time is kept. Missing verification,
expired/future statements, symlinks and a file replaced during verification fail
closed. Clearing the file never replaces the executor's signed-control and
permission checks. Resume is idempotent when the file is already absent, and reports
whether it cleared a stop or found none. Resume serializes through `halt.lock`;
the executor stays stopped while that lock exists. A Halt racing removal wins.
After a crashed Resume, establish that the lock holder has stopped before removing
the leftover `halt.lock`; `awp halt` remains available throughout recovery.

The Resume must be signed **after** the local stop. Its browser timestamp is compared
strictly with the later of HALT's recorded stop time and its modification time on
the agent's computer. Clock skew between
devices can delay or refuse resume; refusal is the safe direction. Correct the clocks
and sign a new Resume if needed. The command also refuses future-dated statements.

To unload the macOS service independently of pod access:

```sh
launchctl bootout gui/$UID/org.jeswr.agent
```

This stops the launchd job; it does not clear HALT or issue Resume. To load the
installed job again, run
`launchctl bootstrap gui/$UID "$HOME/Library/LaunchAgents/org.jeswr.agent.plist"`,
then follow the resume steps.

`install-launchd` asks before any writes. On macOS it creates
`~/Library/LaunchAgents/org.jeswr.agent.plist` with KeepAlive, RunAtLoad, private
umask and logs under `~/Library/Logs/jeswr-agent/`. Supply an absolute Node command
including the trusted preload, executable and `run` argument. It refuses an
existing plist or symlink and does not load the job. Noninteractive invocations
cancel. Operational errors discard arbitrary exception text; command output and
logs redact paths, WebIDs and addresses.
`install-systemd` does the same for a Linux user unit (`jeswr-agent.service`): it asks first, never
replaces an existing file, and prints the command that starts the service instead of running it. OAuth authorization URLs go only to the
host's explicit browser opener, never to its logger.

Run the app's `lint`, `build`, `typecheck`, `test`, then the repository gate. Tests
use synthetic credentials, generated keys and an isolated memory-backed CSS 7.2
fixture with debug identities and real WAC checks. The fixture is loopback-only;
its debug authentication is never used by production composition. The suite covers
private ingestion, deterministic triage, proposal eligibility, signed approval and
halt, executor transmission, audit mirroring, scheduler and shutdown races, CLI
validation and confirmation-gated plist creation. On macOS the installer test also
runs `plutil -lint`; elsewhere Python plistlib validates the XML plist.

<!-- AUTHORED-BY Codex GPT-6.1-Sol -->

<!-- AUTHORED-BY Codex GPT-6 -->

The A-042 cloud variant is **undeployed**. Build its nonroot distroless Node 24
image from the workspace root with
`docker build -f apps/agent-daemon/Containerfile -t agent-daemon:local .`.
The build uses the frozen workspace lock, disables dependency lifecycle scripts,
builds dependencies first, prunes the workspace and installs its production tree
with `--prod --frozen-lockfile --offline --ignore-scripts`. This preserves locked
resolutions without pnpm's legacy deployment, which overrides frozen-lockfile.
The runtime retains the pruned workspace layout, with `/app/bin` and `/app/dist`
symlinks preserving the derived-image contract. No credentials or host-specific
composition are baked into the base image.

The cloud executable is `bin/awp-cloud.mjs`. A reviewed derived image must copy a
trusted composition to `/app/host/compose.mjs` and run Node with
`--import /app/host/compose.mjs /app/bin/awp-cloud.mjs`. That preload imports
`configureCloud` from `/app/dist/index.js` and registers an async factory. The
factory receives `{ store, local, lease, apiKey }` and returns
`{ daemon, bindings, gate, close }` for gate-backed ingress. Construct the normal
daemon with those local state capabilities and the supplied process lease. Pass
the same `createInboundGate(...)` handle to the daemon and cloud composition.
The daemon opens it inside the lease. Retain all A-012 authority,
executor, outbox, audit and shutdown obligations described above. The cloud owner
acquires the file lease before composing the host and retains it through daemon
and inbound handler drain. `close` releases the pod session before that file lease
is released. No composition is inferred from the environment, downloaded, or read
from the credential mount.

`bindings` must enumerate **all** ingest and executor binding IDs. The cloud host
allows only explicit network-capable binding IDs; iMessage, linked-device Signal
and WhatsApp, MCP subprocesses (`mcp`) and unknown bindings are refused; the remote
MCP send carriage is allowed as `mcp-http`. The host must
include `a2a`. With a gate supplied, the listener uses `createGateReceiver(gate)`
for `CloudComposition.a2a` by default. A trusted preload can supply its own
receive-only `a2a({ body, headers, signal })` adapter. It must honor cancellation
and verify the peer and signed envelope before durable admission. A composition with only
that receiver serves A2A and probes. Startup requires a gate or a trusted A2A
receiver.

Cloud configuration requires `AGENT_ENVIRONMENT=dev`, `AGENT_A2A_ENABLED=true`, an
absolute `AGENT_CREDENTIAL_DIR` and port `AGENT_A2A_PORT` (default 8080). Only this
explicit entrypoint opens ingress. Both POST routes share 64 slots. Each slot is
reserved before reading the request body and held through the receiver call.

- `POST /a2a` accepts `application/json` with an A2A 1.0 JSON-RPC
  `SendMessage` request declaring the required message-format extension. The built-in
  receiver passes the bytes and headers to the gate as A2A request carriage. The
  gate checks the signed data part and discards untrusted text and file parts.
  Invalid JSON-RPC request framing returns 400 with a `malformed` reason. For
  recognized requests, the A2A response carries the JSON receipt or refusal code.
  The built-in receiver accepts up to 65,024 request bytes, reserving 512 bytes
  of the reference client's 64 KiB limit for the response envelope and receipt,
  including the longest refusal reason. It allows up to 16,384 UTF-16 code units
  and 32,512 serialized UTF-8 bytes per string correlation ID, including JSON
  quotes and escapes, because the response carries two copies of the ID.
- `POST /answerable` requires the composed gate and accepts a signed message as
  the body with `application/vnd.answerable.document+json` or
  `application/vnd.answerable.signed+json`, up to 64 KiB. The JSON body is
  `{"outcome":"admitted"}` or a reason code such as `{"reason":"bad-signature"}`.

The listener rejects unsupported media types with 415, oversized bodies with
413 and unsupported `Expect` values with 417. At capacity or during shutdown
it returns 503 before processing the request. For early refusals it stops reading
and closes the connection after sending the response.
Under TR-8 both built-in entrances return HTTP 200 once the gate records its
decision, for admission and refusal alike. Once the listener reads a complete
body, an empty HTTP 503 means the daemon could not record a decision. Either
outcome's commit failure produces the same status, empty body and headers.
The gate verifies against its pinned trust and records its decision. It refuses malformed
or unsigned messages, unknown keys, failed proofs, replayed messages, and invalid
audiences or validity windows. Both built-in receivers expose only the receipt
or reason code. Custom A2A receivers have a 64 KiB limit in each direction.
Any protocol message the reference runtime prepares stays in
its internal outbox. Ingress has no send capability.

The listener also exposes body-free `GET /livez` and `/readyz` process probes.
Probes report ingress availability. The executor checks pod authority and provider
availability independently.

Mount a dedicated Azure Files SMB share at `/var/lib/jeswr-agent`, owned by UID/GID
65532 with `dir_mode=0700,file_mode=0600`. Existing credential-store checks remain
mandatory; an incompatible mount fails startup. Profiles, grants, cursors, proposal
results, ledger and the exclusive process lease persist across revisions. Keep one
replica and single-revision mode. A crash leaves its lease intact; prove that old
writers and provider requests are stopped before manual recovery. Never remove a
lease by age or as part of image startup. Verify SMB exclusive creation, rename
and fsync behavior before authorizing a real deployment.

ACA resolves versionless Key Vault secret references using a dedicated UAMI and
secret-scoped `Key Vault Secrets User` assignments. The factory's
`apiKey("openai" | "anthropic")` reads only the corresponding injected environment
variable. Supply it to the gateway's explicit token seam; API keys are not copied
to token-file records (whose provenance contract remains 1Password-specific).
Pod client credentials use separate ACA secret references consumed by the trusted
host's pod-auth composition. No Azure SDK, runtime 1Password call, interactive
OAuth listener, provider request or real credentials are needed to build or test.

[The GitOps handoff](deploy/gitops/README.md) contains the dev-only Bicep module and
its integration requirements. Nothing is connected to a deploy workflow. Jesse's
explicit go is required before enabling or deploying it.

CI's `agent-daemon-container` workflow builds and imports the production tree on
distroless Node 24, checks that build/test dependencies are absent, and builds the
`css-test` target. The latter runs the existing A-012 memory-CSS golden path
(private inbound data, proposal, signed approval, transmission, audit, signed halt)
and the cloud regressions inside distroless Node 24 with container networking
disabled. Locally:

```sh
docker build -f apps/agent-daemon/Containerfile --target css-test -t agent-daemon:css .
docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges agent-daemon:css
```
The [D-2 spending-limit demo](demos/README.md) exercises hostile email and A2A
fixtures, Transfer prohibition, cumulative GBP 30/day soft caps and printed audit
evidence against local CSS. Run it with `pnpm --filter @jeswr/app-agent-daemon run demo:d2`.
The [D-1 mortgage demo](demos/README.md#d-1-structured-bindings-vs-a-browser-agent-a-039--sst-8ru)
runs the same synthetic quote-and-booking task over A2A and email-MIME bindings and through
a scripted Playwright browser agent, then compares their `awp stats` exports. Run it with
`pnpm --filter @jeswr/app-agent-daemon run demo:d1`. Its fake-provider numbers are not measurements.

<!-- AUTHORED-BY Codex GPT-6 -->

> Experimental — AI-agent-generated. Task instrumentation and offline statistics are implemented (A-045 / sst-v2c).

## Export task statistics

```sh
pnpm exec turbo run build --filter=@jeswr/app-agent-daemon...
node apps/agent-daemon/bin/awp.mjs stats --ledger /private/runtime/ledger/events.jsonl
node apps/agent-daemon/bin/awp.mjs stats --ledger /private/runtime/ledger/events.jsonl --task paper-run-1 --format csv
```

The installed binary is `awp`. `stats` uses the configured host ledger by default.
`--ledger` selects an explicit local ledger path without requiring a host,
including any sibling `.seg-<sequence>` archives retained by `FileLedger`.
It reads and verifies the evidence without appending, rotating, pruning or
contacting a provider. The default format is JSON; CSV has a stable header and
one row per task, sorted by task ID. A valid empty selection succeeds with no
task rows. Output goes to stdout; diagnostics go to stderr. Exit 0 means the
export succeeded; malformed arguments exit 2. Invalid task labels, absent storage,
corrupt evidence or invalid counters exit 1 with scrubbed diagnostics.

The trusted composition selects the default ledger; offline exports select it explicitly.
Pruned prefixes and entries without a task ID produce diagnostics; JSON carries
these limits and CSV repeats them per row. JSON's `unassigned` object also reports
counters for events without task IDs; CSV includes a summary row with an empty
task ID when such events exist, including when filtering a named task. See
[`@jeswr/agent-audit`](../../packages/agent-audit/README.md#task-statistics-a-045)
for counter definitions, nearest-rank latency percentiles, tool-call linking,
approval-wait counting and integrity/completeness limits.

## Record a task

Normal daemon runs derive a stable opaque `task-<sha256>` label from the configured
account, imported message location and raw digest before invoking the Reader.
The hashed account/thread context supplies the conversation IRI. Ingest, Reader
and Proposer model calls (including failures), and generated proposal evidence carry
this trusted `TaskContext`; model-returned task labels and conversation fields never
choose it. Empty and multiple-proposal results retain the same inbound task label.
Cursor retries and cached Proposer results reuse it across restarts. The daemon records token
breakdowns and scalar totals when the provider reports usage. Failed calls record
`model-call-failed`, retries and latency rounded to milliseconds.
Trusted host compositions can also record explicit experimental tasks with `TaskRecorder`:

```ts
import { TaskRecorder } from '@jeswr/app-agent-daemon';

// writer is the runtime's existing AuditWriter, with its scoped pod mirror.
const task = new TaskRecorder({
  taskId: 'paper-run-1',
  conversation: 'urn:conversation:1',
  agent: 'https://pod.example/agent#me',
  owner: 'https://pod.example/profile#me',
}, writer);
await task.append({ type: 'conversation', id: 'urn:conversation:1' }, at);
await task.append({ type: 'proposal', id: 'urn:proposal:1' }, at);
await task.append({
  type: 'transmission', id: 'urn:transmission:1', proposal: 'urn:proposal:1', status: 'sent',
}, at);
```

Construct one recorder from trusted conversation context and retain its task ID
through proposals and transmissions. It snapshots and stamps that context on
every record; event data cannot override it. `task.modelCall(call, at)` accepts
the gateway's returned counters, including `GatewayError.calls`, and explicitly
projects allowed identifiers and counts. Record failures as well as successes.
For individual tool measurements use `task.append({ type: 'tool-call', id,
modelCall, tool, latencyMs, retries }, at)`; the producing `modelCall` link avoids
double-counting a gateway summary. Arguments, results and prompts are excluded.
Append the runtime's `confirm-required` decision when awaiting owner approval.

Await each append. Validation and mirror failures propagate exactly as with
`AuditWriter`; a failed mirror can leave durable local evidence, so retry its
mirror sync instead of repeating the append. This helper records observations;
the executor remains responsible for authorization, approvals and transmission.
New packages remain private per ADR-001 D5.

Run `pnpm run lint`, `pnpm run build`, `pnpm run typecheck`, and `pnpm run test` here.

<!-- AUTHORED-BY Codex GPT-6.1-Sol -->

## Scheduled connector job (CON-A2 / sst-q0cp)

Connector sync is **opt-in and off by default**. `composeDaemon` composes the job only
when its options include `connectors: { enabled: true }` (a `prepare`-supplied
`connectors` job is also used only then). The `awp run --connectors` and
`awp once --connectors` flags pass `{ connectors: true }` to the lazy composition
factory given to `createCliHost`; the trusted preload forwards it as
`composeDaemon({ ..., connectors: { enabled: request.connectors } })`. A flag whose
composition returns no job, or a pre-composed daemon, fails closed. Cloud compositions
opt in the same way. Trusted embedded hosts supply `createConnectorsJob(...)` as
`DaemonOptions.connectors`.

The job reads the owner's bounded JSON connection array at
`<pod>/integrations/connections.json` and uses pod-connectors' existing owner-only
`integrations/<id>/state.json`. Both require advertised in-container WAC ACL links;
protection precedes JSON access and is installed once per long-lived store (and again
before creating a document), not on every poll. Settings are polled with a conditional
GET on the last ETag and re-parsed only on change; state documents are read only for
connections that are due. A missing settings document means no connections.
Read the [scheduler contract](../../packages/pod-connectors/README.md#scheduled-connectors-con-a2--sst-q0cp)
for settings, `enabledAt`, health, intervals, retries, account cursors and re-enablement.
Only opaque account ids and trusted registry adapters are accepted; settings cannot
select code, provider configuration, transports or credentials. Invalid rows are
skipped individually and listed as `invalid-config`.

Owner UIs that re-enable a connection must write `enabled: true`, drop `status` and set
`enabledAt` to the current ISO instant; any daemon process then clears the needs-reauth
latch, because the value differs from the one the latch recorded (no clock comparison). The job itself never enables connections.

An explicit privacy refusal blocks writes to that store until a successful recheck.
After fixing the WAC policy, an authenticated owner can ask the trusted host to call
`await job.recheckPrivateDestination("settings", signal)` for the settings document or
`await job.recheckPrivateDestination({ connectorId, account }, signal)` for a checkpoint
on the **running** job returned by `createConnectorsJob`. With `composeDaemon`, that job
is available as `composition.connectors` when connector sync is enabled. Custom jobs
may omit this method. The checkpoint belongs to all accounts of that connector. The
named connection must still be enabled with the same `enabledAt` before and after
verification. Neither polling nor listing nor changing accounts clears the refusal.
Hosts must expose this operation only to the owner.

The recheck uses fresh checks and cannot create missing parent containers. A missing
parent must be restored first. A cancellation, failed check, concurrent poll or superseding
owner action returns `false` and leaves the refusal in place. On success, the job drops
that store's cached ACL and validators. The next scheduled attempt still observes its
back-off, verifies the destination again and confirms each JSON write. Recovery does
not enable a connection, clear a reauthorization requirement or change a cursor.

The default `pendingVaultTokenSource` deliberately throws `NoVaultError` ("no token vault
on this host"). It is the sst-3erb vault integration stub: each due run is skipped without
provider traffic, without latching `needs-reauth` and without changing the owner's shared
settings, so another host (or the owner's app) with working grants keeps syncing; the
connection backs off in memory. A trusted host can later inject its
vault-backed `TokenSource` (optionally with `invalidate`, called only after two
consecutive source 401s confirm an invalid access token, only for the grant that run
used and never when the owner's re-enable superseded the latch; it should discard only
a token matching that grant), registry and separate
pristine `sourceFetch`. The canonical `profileDocumentUrl` comes from the host's profile
load; composition without it uses the configured owner's document and refuses redirects.

The job is isolated from the daemon. `once` runs one connectors pass after channel ingest
and `runOutboxOnce` (approved transmissions never wait for connectors), bounded by the
job's run limit (`runTimeoutMs`, default 15 minutes) and wrapped in a try/catch. Each
connector run has the same limit, and runs are claimed per account in the shared state, so
a launchd and a cloud host sharing one pod do not import the same connection twice. `run` polls connections every 30 seconds independently of
channel ingestion and feeds a continuous worker pool (cap two), so a long run never
delays another connector's schedule. A failed pass logs the fixed
`Connectors pass failed` message, never faults the daemon, and backs off on its own
(30 s doubling to 30 min, reset after a good pass); a single connection's persistence
failure logs `Connector run failed` and backs off only that connection. Shutdown aborts
source/Pod I/O and drains the job before executor drain and process lease release.
The same composition works in launchd and cloud hosts; retain the existing exclusive
lease across all of it, including during deployment. Logs contain only fixed messages,
never provider errors.

`awp connectors` lists `connectorId account enabled|disabled health` (`-` for ids an
invalid row could not validate). It is read-only: bounded GETs, no ACL, settings or
state writes. `createCliHost` uses the job returned by its lazy factory (called with
`{ connectors: true }`) and closes that pod session after listing. A host may instead
supply an owner-authenticated `ConnectorsJob.list` callback as
`createCliHost({ connectors, ... })` to avoid composing models. That callback owns and
closes any temporary session. Missing composition fails closed. The CLI projects
validated opaque ids and health only, excluding cursors, credentials and arbitrary
exception text. No health page UI is included.
