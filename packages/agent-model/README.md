<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->

# @jeswr/agent-model

> Experimental — AI-agent-generated. Private until conformance review.

Channel-neutral interaction types, bounded message validation, conversation transitions,
canonical digests and RDF mappings for the ten pod record families in agent DESIGN §2.4.

Every message kind may carry `authorship: { method: "model-output", onBehalfOf }`.
The party must match a present `from.onBehalfOf`. Content is still limited to one
attributed prose reply. The schema cannot tell free text from vocabulary, so it does
not detect a missing authorship mark.

The local `transmission-settled` conversation event records executor delivery evidence by
action proposal in `state.transmissions`, including after conversation closure. It does not
consume a protocol message or change agreement performance outcomes or phase. Protocol
`receipt` messages must reference the active agreement and remain the performance contract.

```ts
import { toRdf, fromRdf, recordToTurtle, recordFromTurtle } from '@jeswr/agent-model';
import { exampleRecords } from '@jeswr/agent-model/testing';

const account = exampleRecords.account;
const dataset = toRdf(account);
const restored = fromRdf(dataset, account.id);
const turtle = await recordToTurtle(account);
const parsed = await recordFromTurtle(turtle, account.id);
```

Every record has a `type` discriminator and an absolute `id`. Records are strict:
unknown fields, ambiguous scalar values, wrong RDF datatypes and malformed nested
content are refused. Optional fields are omitted when absent. Dates preserve their
original lexical form. Ordered arrays use RDF sequences; extracted structured content,
audit payloads and opaque proofs use `rdf:JSON` literals. Typed fields remain queryable. Nested structures may use blank nodes on input;
record IDs and authority references remain absolute IRIs.

Channel capabilities may include a `description` for provider limitations. It maps
to `dcterms:description` and grants no permission to send.
An optional `account` reference (`agent:account`) identifies account-specific observations.
`grantedScopes` (`agent:grantedScopes`, an ordered sequence of provider scope names) requires
that reference. An absent list means unreported; an empty list means no grants. These daemon
observations convey no permission to act. Descriptors without an account remain binding-wide;
consumers must never apply another account's scopes or last ingest time to the current account.
`accountDescriptorCandidates`, `accountDescriptor` and `accountDescriptorConflict` apply
that rule: account-specific descriptors for the account's binding win, binding-wide ones are
the fallback, and several candidates are a conflict rather than a silent choice.
`accountBinding` maps an inventory channel and provider to the binding identifier, including
provider names that differ from it (`telegram_bot` is `telegram`, `atproto` is `bluesky`).
These fields extend the hand-written RDF mappings; generating the agent records is tracked
by bead sst-n9iw.

Accounts expose `channelHandleHash`; intents expose `recipientHash`. Callers compute
salted hashes before constructing records. No handle-resolution or send operation exists.
Accounts may also carry a strict `inventory` object with all salted `channelHandles`,
unresolved `credentialRefs`, setup status, observation/test dates (reported text), historic
connector evidence and identity conflicts. Inventory lists use RDF sequences; evidence and
conflict items use `rdf:JSON`. The primary handle remains scalar and may be omitted only
when an explicit inventory has no handles. Inventory observations establish no live access.
Owner restrictions, label and binding state remain separate from inventory.
`SetBindingState` control statements require the target account IRI, binding, and a binding
state or restrictions. Restriction-only changes omit the binding state so they cannot reconnect
an account that another device disconnected.
They may carry an optional `restrictions` object containing all four typed booleans
(`read`, `triage`, `draft`, `send`) through the existing `agent:restrictions` predicate.
Other control kinds cannot carry restrictions. An `Archive` control targets one inbound
message IRI and asks consumers to hide that message from triage queues; the message is kept.
Control parsing validates the complete object but grants no authority without external
signature verification.
Approval and mandate proofs are preserved without verification. A parsed approval is
not authority to act; cryptographic verification and current expiry/revocation checks
belong to agent-mandate and agent-executor. Mandate records reference credentials rather
than issuing or interpreting their policy graphs.

Subpaths: `./core/{types,canonical,schema,limits,conversation}`, `./vocab`,
`./profile/vocabulary`, `./rdf`, `./rdf/serialise`, `./rdf/evidence`, `./testing`.
The pilot query/JSON-LD helpers remain available; `parseTurtle` is asynchronous and uses
fetch-rdf. Vocabulary definitions are shipped in `docs/vocab.ttl`; regenerate them after a build
with `node scripts/generate-vocab.mjs` from this package directory.

The copied core test uses the unchanged pilot integration fixtures through the
test-only personal-agent workspace dependency. Production modules never import it.
The package Turbo override builds only production workspace dependencies first;
typecheck waits for personal-agent's build. This avoids a build-task cycle through
personal-agent → legacy-bridge → agent-channels → agent-model while preserving
the pilot parity tests.

Run `pnpm run lint`, `pnpm run build`, `pnpm run typecheck`, and `pnpm run test` here.
The package remains private per ADR-001 D5.

`SetBindingState` is an append-only per-field settings log: `restrictions` contains one or
more of `read`, `triage`, `draft`, `send`; omitted fields retain their previous values.
`bindingState` is independent. After verifying owner control statements, consumers call
`foldBindingControls(account, verifiedStatements)` to apply matching targets in creation-time,
then statement-IRI order, starting from the account record. The function performs no
cryptographic verification and never mutates its inputs.

Pass a third argument, the time in epoch milliseconds, to decide what holds then:

- A field that limits (`disabled` or `none`, or an action set to `false`) counts as soon as it is
  known, even when its creation time is in the future, and keeps counting after `expires`. Only
  a later statement that permits the same field ends it. At equal instants the limit wins.
- A field that permits counts only between its creation and `expires`, and only for the
  account's own binding. When it lapses, an earlier limit applies again.

`accountAccess(account, statements, at)` turns that into what the agent may do:
a disabled account allows nothing. `bindingLimits(statement)` returns the part of a statement that outlives its expiry, and
`latestBindingControls(statements)` the newest statement for each account. Statements that only
limit are issued with `STANDING_EXPIRY`; older ones that carry a short expiry work the same way.
