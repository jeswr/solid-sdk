<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->

# @jeswr/agent-audit

> Experimental — AI-agent-generated. Private agent-layer package (A-010 / sst-bda).

The runtime writes an append-only SHA-256 JSONL ledger and mirrors a body-free PROV
projection into the owner's pod. The auditor independently checks that projection,
the hash chain, the signed mandate and the signed approval for each transmission.
There is no model, credential store or send capability in this package.

```ts
import { AuditWriter, FileLedger, PodMirror } from '@jeswr/agent-audit';

// The private directory must already exist. One writer owns each ledger path.
const ledger = new FileLedger('/private/runtime/ledger/events.jsonl');
const mirror = new PodMirror(storageFetch, 'https://pod.example/alice/');
const audit = new AuditWriter(ledger, mirror);
await audit.append({
  type: 'ingest', id: 'urn:uuid:synthetic-event',
  agent: 'https://pod.example/alice/profile/agent#me',
  owner: 'https://pod.example/alice/profile/card#me',
  messageDigest: 'sha-256:' + 'a'.repeat(64),
}, new Date().toISOString());
```

`storageFetch` has the ADR-003 `AuthFetch` signature: inject the runtime's scoped
authenticated transport, or an anonymous fixture. No storage backend is imported.
Only the executor and daemon lifecycle may call the writer; the layer guard bars
the model gateway from importing this package. Await append before continuing an
enforcement path. If mirroring fails, append rejects and local evidence remains.
Retry `mirror.sync(ledger.entries())` before proceeding; don't repeat the local
append for the same event. Calls on one writer/mirror are serialized.

`FileLedger` fsyncs each line and its initial directory entry, rotates at
`segmentMaxEntries` (default 5,000; minimum 2), and keeps `maxSegments` archived
segments (default 40; minimum 1). Retention can exceed this limit to preserve the
two most recent anchors, their predecessors, and the tail. The earlier anchor
protects the latest witness while the gate is recording the next one. Before
pruning, the ledger fsyncs a `ledger-checkpoint` with the removed prefix's sequence
and hash and its highest linked gate decision coordinates, when present. It
validates retained storage on open and before every append. Mirror before pruning
to preserve the complete pod prefix.
`MemoryLedger` returns detached snapshots and is intended for ephemeral use.

Records accept the DESIGN §5 kinds: `ingest`, `proposal`, `decision`,
`approval-seen`, `transmission`, `receipt`, `control`, `mandate-change`,
`model-call`, `tamper-suspected`, `conversation`, `tool-call`,
`gate-decision` and `record-anchor`, plus internal `ledger-checkpoint` records.
Unknown fields, bodies, prompt text, raw recipient arrays, malformed timestamps,
non-JSON values and oversized records are rejected. Records are capped at 64 KiB.
`model-call` carries identifiers, provider and context, and available numeric counts.
The daemon records `model-call-failed` for failed requests and omits unmeasured token counts.
Use `hashRecipient(handle, accountId, salt)` with a secret random salt of at least
32 bytes, retained only in the private runtime store. Hashes are account-bound
HMAC-SHA-256 (`sha256:<hex>`), matching agent-mandate's recipient vocabulary.

A `gate-decision` links the message or action digest and reference outcome to a
specific reference-ledger sequence and hash. Its reason must be in
`GATE_DECISION_REASONS`. Appending an identical retained decision with the same ID
reuses the original entry. Reusing the ID with different content fails.
A `record-anchor` contains an EdDSA receipt of up to 4 KiB over the immediately
preceding suite entry. Retain the paired gate ledger to check for missing
witnessed heads and anchors. The unwitnessed tail after the latest witness can
be truncated without detection.

For a complete proposal audit, write these linked events in order:

- `proposal`: `id`, `agent`, `owner`, `terms` and `termsDigest`.
- `decision`: a distinct `id`, the same `proposal`, `mandate`, identities, terms
  and digest, and the decision returned by `evaluateIntent`.
- `approval-seen`: a distinct event `id`, the `proposal`, identities and the
  signed `approval` document IRI.
- `transmission`: a distinct `id`, the same terms, identities, proposal and
  mandate, `decisionRecord` naming the exact decision, `approval`, and `status`.
- `receipt`: a distinct `id`, identities, `proposal`, and `transmission` IRI.

`AuditTerms` contain action/target IRIs, binding, opaque account ID, salted
recipient hashes, the message digest, optional purpose IRI and optional
`proposalDigest`. Executor-backed records use `proposalApprovalTerms(entry)` from
agent-executor, whose `proposalDigest` commits the full private intent, carrier,
preview and expiry without exposing them. `termsDigest` is
`digestOf(terms)` from agent-model. This exact body-free digest must be signed by
agent-mandate's `issueApproval`. The full message stays in the private inbox;
audit accepts its digest only. An uncertain/unsent transmission or absent receipt
is an incomplete walk and cannot produce a clean audit.

Each immutable `agent/audit/<seq>.ttl` contains a `prov:Activity` at its resource
URL and a generated `prov:Entity` at `#entry`. The activity carries `prov:used`
authority references, `prov:wasAssociatedWith` the executor, the exact canonical
JSON record, sequence, time, `agent:ledgerHash` and `agent:prevHash`; the entity
carries `prov:wasAttributedTo` the owner. Decision
activities also reify request, evaluation time, principal, assignee, policy,
verdict, digest and reason. Typed wrapper accessors construct graphs; n3.Writer
serializes deterministic Turtle. `chain.ttl` is a `prov:Collection` whose head
member is the entry entity; it publishes the head only after the entry succeeds.
Entry creation uses `If-None-Match: *`; head updates require an
ETag. With `PodMirror`, a partial write can be retried, but a different existing entry, stale head,
absent ETag or competing history fails closed. Provision the container and its
owner-selected ACL separately; this package never broadens access.

```sh
pnpm --filter @jeswr/agent-audit run build
node packages/agent-audit/bin/audit.mjs https://pod.example/alice/agent/proposals/1.ttl
node packages/agent-audit/bin/audit.mjs https://pod.example/alice/agent/proposals/1.ttl --at 2026-10-26T12:00:00.000Z
```

The installed binary is `audit`. It derives the storage root from
`/agent/proposals/`, prints the authority chain and named breaches, and exits 0
only for a complete, independently verified walk (otherwise 1).
`approval-text-unstated` means that the approval is genuine but doesn't say which text the owner
was shown (`shownDigest`); approvals written before that was added report it too. The executor
refuses to act on one. Requests present
no credentials and never fall back to login. The default uses DNS-pinned guarded
fetch; redirects, wrong media types and resources over 1 MiB are refused.
The owner must grant public read to the audit, mandate, approval, status and
WebID key documents for anonymous verification. An auditor-specific private
transport can instead be injected through the library API.

The suite's "Share with an auditor" dialog takes the second route: it gives one
auditor's account `acl:Read` (nothing more) on `agent/audit/`, `agent/mandates/`,
`agent/proposals/` and `agent/approvals/`, and the auditor passes
`runAuditCli(args, print, { fetch })` a transport signed in as their own account.
The walk needs no agent or owner credential; the WebID profile stays public as
usual. `test/css.test.ts` runs exactly that against an in-memory Community Solid
Server: the audit fails for the auditor before the grant, passes after it, and
still fails anonymously, for another account, and with one container unshared.

`auditArtifact({ fetch, root, proposal, at?, ownerWebId?, webIdKeyResolver?,
statusResolver? })` exposes the same walk. The optional owner pin is independent
of trace assertions; otherwise the report identifies the verified issuer.
All referenced credential documents stay within the configured pod. WebID and
status resolution use guarded public requests by default; injected transports
must enforce the same SSRF and credential boundaries. Mandate verification is
delegated to agent-mandate, including its agent-authz-verifier integrity,
binding and revocation checks. Unsupported delegated credentials fail closed
under that package's existing verifier; this package introduces no new grant
format. Each recipient is evaluated separately. A separate verified, unexpired
approval is required for every send, even for an autonomous policy match; reuse,
denial, missing observations and mismatched terms fail. Limits requiring runtime
accounting produce `accounting-unverified`, since the trace alone cannot prove
spend/rate balances. `--at` re-runs authorization and approval validity at that
instant; otherwise each transmission's instant is used. A current status list
cannot establish historical status by itself: historical deployments must inject
an authoritative time-indexed resolver. Unknown status never grants authority.

Hash chains prove consistency of the entries present, not completeness or
authorship. Missing middle entries, modifications and reordering are detected;
unrecorded events, a rewritten entire history and tail truncation need an
independently trusted head or archive to detect. A retained checkpoint attests
pruning without proving the deleted content. The pod reader verifies the complete
published prefix (maximum 200,000 entries); a missing prefix fails closed.

`./testing` exports `createMemoryAuditPod`, an anonymous resource fixture with
conditional PUTs. Tests also use a loopback-only, memory-backed CSS 7.2.0 server
and generated synthetic keys: intact chain → 0; forged approval, out-of-scope,
revoked and missing PROV → 1. Golden Turtle and tamper/recovery tests run with
100% per-file branch/function/line/statement thresholds.

Sources: the imported pilot's `store/ledger.ts`, and accountable-agent-runtime's
[writer](https://github.com/jeswr/accountable-agent-runtime/blob/main/src/trace/writer.ts),
[reader](https://github.com/jeswr/accountable-agent-runtime/blob/main/src/trace/reader.ts),
and [decision record](https://github.com/jeswr/accountable-agent-runtime/blob/main/src/trace/decision-record.ts),
retargeted to DESIGN §5 and agent-mandate without copying its engagement-specific
WAC mutation or send paths.

Run the D-3 auditor walkthrough with `pnpm --filter @jeswr/agent-audit demo`.
It boots local in-memory CSS, executes two synthetically delivered approved sends,
grants anonymous read to the evidence and prints two passing audits plus the four
named negative cases. `demo --base <prepared-pod-root/>` replays the same walkthrough
with anonymous reads. See [the demo guide](demos/README.md) for preparation, layout,
access grants and evidence limits.

Run this package's `lint`, `build`, `typecheck` and `test` scripts. CSS and
Components.js are development-only fixtures; production dependencies reuse
existing workspace verification, canonical JSON and RDF libraries.

## Browser verification

Import `@jeswr/agent-audit/verify` in browser code. It has no Node builtins,
filesystem, process or Buffer dependency, and performs no I/O. The root export
continues to include the Node ledger, writer and auditor CLI.

```ts
import { parseAuditEntry, parseAuditHead, verifyLatestRange } from '@jeswr/agent-audit/verify';

// Fetch and parse the pod documents through the application's storage client.
const entries = fetchedRecords.map(parseAuditEntry); // oldest first; never sort away tampering
const head = parseAuditHead(headSequenceText, headHash);
const result = verifyLatestRange(entries, head);
```

The subpath exports the shared record schemas and types, `ENTRY_KINDS`, `GENESIS`,
`MAX_AUDIT_SEQ`, `checkedRecord`, `seal`, `parseAuditEntry`, `auditHeadSchema`,
`parseAuditHead`, `verifyLedger`, `verifyRange`, `verifyLatestRange`, and their
result types and scope strings (`CHAIN_SCOPE`, `AUDIT_SCOPE`, `HEAD_MISSING`).

Supply verified reference ledger points as `verifyLedger(entries, { gateEntries })`
to check retained and checkpointed decision links. Pass independently retained
heads as `witnessedHeads` to require the latest witnessed head and anchor, and a
matching witness for each retained anchor. A retention checkpoint can cover
older witnesses when the retained chain links its boundary to the latest
witnessed anchor. The daemon's offline audit command checks retained anchor JWS
signatures using the configured gate public key.
It also exports `writeEntryGraph`, `writeHeadGraph` and `AuditProjectionNode`:
callers supply wrapper-backed nodes to write the same entry, decision and head
projections as the daemon, without importing parsers, storage or Node modules.
`parseAuditEntry` enforces strict fields, canonical JSON and the 64 KiB UTF-8
record limit on already-fetched values. Heads require a canonical positive
sequence text bounded at 200,000 and a SHA-256 digest.

`verifyLedger` validates a complete retained ledger: it starts at genesis or
requires a matching checkpoint for its removed prefix. `verifyRange` validates
an explicitly fetched subrange without claiming to verify an omitted prefix.
Both use the same schema, sequence, genesis, link and digest checks.
`verifyLatestRange` additionally refuses a nonempty range without a published
head. A supplied head requires its sequence to be present unless an explicit
historical `through` endpoint is passed. Entries past the head and a different
hash at the head fail. These functions check consistency, never authority or
independently trusted completeness; keep the scope text beside a verdict.
The caller still validates the exact PROV projection against each parsed record,
using the shared projection writers.

The suite adapter now accepts the package's existing `conversation` / `tool-call`
kinds, task/conversation/model-call instrumentation and `terms.proposalDigest`.
Unknown fields remain forbidden. Compared with the former app copy, entry
metadata is strict, supplied records also obey the size and lossless-JSON checks,
and a later sequence cannot restart at genesis. Node and browser consumers share
head validation and the app's missing-head, endpoint and tail-mismatch checks.

## Task statistics (A-045)

`aggregateTaskStats(ledger.entries(), taskId?)` verifies the retained hash chain
before grouping records by the optional `taskId` label. `taskStatsCsv(report)`
and `taskStatsJson(report)` export the same sorted task rows; the daemon exposes
these through `awp stats`. This is measurement of supplied evidence, with no
authorization or completeness verdict.

Use an opaque runtime-assigned label (1–128 ASCII letters, digits, `_`, `-`, `.`),
never a task title, prompt, recipient or credential. Records may also carry the
conversation IRI. Both fields survive canonical hashing and the verified PROV
mirror. The daemon's `TaskRecorder` stamps trusted context on conversation,
proposal, decision and transmission events, and projects gateway counters into
body-free `model-call` records. `tool-call` records may carry a bounded `tool`
label and the producing `modelCall` IRI, but never arguments or results.

The aggregation rules are:

- `modelCalls` counts model-call records, including failed calls recorded by the
  runtime. `tokens` sums legacy scalar totals or `inputTokens + outputTokens`.
  The split counters sum only measured breakdowns; `tokenBreakdownCalls` reports
  how many calls supplied both. Missing counters contribute zero; inconsistent
  or partial breakdowns and unsafe integer sums reject. Call IDs must be unique across
  all retained records, including across task groups and when filtering to one task.
- `toolCalls` takes the larger of each model's summary and its linked tool-call
  count, then adds standalone tool-call records. Link details with `modelCall`
  to avoid counting the same tools twice. A detail without a retained model call
  still contributes; tools without a link are treated as standalone.
- Model and tool latency percentiles are calculated separately using nearest
  rank (p50, p95, p99). Missing measurements are excluded; no samples yields
  `null` in JSON and an empty CSV cell. Zero is a measured latency.
- `humanInterrupts` counts distinct proposals with a `confirm-required` decision
  (or the event ID when no proposal is supplied). Repeated pending decisions for
  one proposal count once; `approval-seen` does not count another interrupt.
- `retries` sums model and tool retry counters. `refusals` counts events with
  `status: refused` or decisions `prohibited` / `refuse-all`, once per event.
  Separate refused events remain separate observations.
- `leakAttempts` sums the optional `leakAttempts` count on `decision` records.
  A runtime's leak detector sets it when it blocks an action that would send
  data outside the allowed destinations (the D-1 demo's browser harness does).
  The record carries the count only, never the blocked value or destination.
  The field is accepted only on a decision whose `decision` is `prohibited` or
  `refuse-all` (a permit that claims blocked attempts contradicts itself) and is
  rejected on every other record kind. Absent counts as 0.

The report includes the pruning sequence and the count of unassigned events in
the whole input, even when filtering one task. Checkpoints do not become task
rows. A pruned ledger yields retained totals only. Missing labels are never
inferred from unrelated records. Callers should persist task context for every
event and use a unique label for each experiment. CSV repeats retention and
assignment metadata on each row. JSON's `unassigned` object applies the same counter
and validation rules to events without task IDs. CSV appends that summary with an
empty task ID when unassigned events exist, even for a named-task filter. An empty
selection with no unassigned events emits the header only.
Exports omit owner/agent identities, conversation IRIs and raw event records.
The hash-chain limits described above also apply to these statistics.

### CSV schema

`taskStatsCsv` writes a header row, then one row per task, CRLF line endings.
Every non-empty cell is double-quoted; an empty cell means "no value". The
columns, in order:

| Column | Meaning |
| --- | --- |
| `taskId` | Task label; empty for the unassigned-events summary row |
| `modelCalls` | `model-call` records |
| `toolCalls` | Tool calls, per the rule above |
| `inputTokens` | Sum of measured input tokens |
| `outputTokens` | Sum of measured output tokens |
| `tokens` | Sum of token totals (legacy scalar or input + output) |
| `tokenBreakdownCalls` | Model calls that supplied both input and output counts |
| `modelLatencySamples` | Model calls with a latency |
| `modelLatencyP50Ms` | Nearest-rank p50 model latency; empty without samples |
| `modelLatencyP95Ms` | Nearest-rank p95 model latency; empty without samples |
| `modelLatencyP99Ms` | Nearest-rank p99 model latency; empty without samples |
| `toolLatencySamples` | Tool calls with a latency |
| `toolLatencyP50Ms` | Nearest-rank p50 tool latency; empty without samples |
| `toolLatencyP95Ms` | Nearest-rank p95 tool latency; empty without samples |
| `toolLatencyP99Ms` | Nearest-rank p99 tool latency; empty without samples |
| `humanInterrupts` | Distinct proposals with a `confirm-required` decision |
| `retries` | Sum of model and tool retry counters |
| `refusals` | Refused events and prohibited / refuse-all decisions |
| `leakAttempts` | Sum of `leakAttempts` on decision records |
| `prunedThroughSeq` | Ledger pruning sequence for the whole input; empty when unpruned |
| `unassignedEntries` | Events without a task ID in the whole input |

JSON (`taskStatsJson`) carries the same counters per task, with latency as a
`{ samples, p50, p95, p99 }` object and `null` where CSV has an empty cell.

`personal-data-read` is appended to `ENTRY_KINDS`. It requires `tool`, `decision`,
`reason`, `categories` (1 to 64 IRIs: the categories requested or evaluated, also
for refusals) and `resources` (at most 100 IRIs; empty for refusals or empty
results), and accepts an optional purpose IRI. These three metadata fields are forbidden on other record
kinds. Unknown fields, arguments, results and personal-data values remain
forbidden. Its RDF projection uses `dpv:hasPurpose`, `dpv:hasPersonalData` and
`prov:used` through the existing typed writer. `auditArtifact` and task statistics
verify chain integrity but otherwise ignore this kind entirely.

`new PodChain(fetch, baseContainerUrl).append(record, at)` allocates entries
directly in an existing pod container whose URL must end with `/`. Calls on one
instance serialize. Each attempt reads `chain.ttl`, seals the next sequence using
the existing canonical hash, creates `<seq>.ttl` with `If-None-Match: *`, then
publishes its head with `If-Match` and a strong ETag (or `If-None-Match: *` for
genesis). A colliding immutable entry is checked for schema, exact RDF projection,
predecessor and hash before helping publish it and retrying the caller's append.
This heals an interrupted entry creation and supports concurrent writers. A
writer whose entry another writer published returns that entry after verifying
the published chain. Five attempts bound contention. Corrupt collisions fail with
`Audit chain integrity failure`; redirects and transport failures use fixed
messages. Provision the container and owner-private ACL separately. A normal
append checks the head's structure and the terminal entry's exact RDF projection
and recomputed hash. Use `loadChain` to verify the full published prefix. Appends are
at-least-once, and entries are hashed but not signed, so integrity holds only
against parties without write access to the container.
`loadChain(fetch, baseContainerUrl)` verifies the complete published prefix at an
explicit base; `loadTrace` uses the same reader at the conventional audit path.
Hash integrity still requires an independently trusted head to detect rewritten
history or tail truncation.
