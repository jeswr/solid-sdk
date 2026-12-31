<!-- AUTHORED-BY Claude Fable 5.2 (Brief 60-46) -->
<!-- AUTHORED-BY GPT-6.3-Astra (OpenAI Codex) -->
<!-- AUTHORED-BY Claude Opus 5.5 -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-c) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28) -->
<!-- AUTHORED-BY Claude Opus 5.6 -->

# @jeswr/agent-reference

Brief 22d runs complete pinned JSON-LD messages, with content-addressed attachments,
JCS/JWS or RDFC/Data Integrity authenticity, live message/intent views and full-document
packet inspection. The two mortgage journeys also run under Data Integrity. Core model
types alias their wrappers' live surfaces; `check:rdf-pipeline` reports **0 hard failures**
and **216 explicit allowances**. This is still a partial migration:
legacy input compatibility and remaining policy/store adapters are visible in those allowances;
action approvals that precede message construction retain their original intent bindings.
Message-release approvals retain the document and attachment bytes and bind the selected
suite's full document digest, including after restart. Every scenario packet includes
the document and its RDF graph. See `ENGINE-REPORT.md` and `RDF-PIPELINE-STATUS.json` for exact limits, completed
parts, remaining boundaries and validation results.

The reference agent runtime of the accountable agent architecture. It began as the September
pilot runtime lifted from `@jeswr/personal-agent/pilot`, and now executes profile/scenario
data through the same checked runtime:

- `core/` — the transport-neutral message model, conversation state machine, limits, schema
- `mechanisms/` — JWS signing, pinned trust store, owner mandates over an ODRL subset,
  signed statements, policy engines
- `profile/` — configurations, implementation descriptions, vocabulary
- `runtime/` — the agent runtime (inbound pipeline, executor, transmission, retention)
- `store/` — state stores and the hash-chained ledger
- `bindings/direct` — the in-process direct binding
- `domains/`, `fixtures/`, `scenarios/` — the synthetic mortgage flow and what it needs
  (purpose-bound store, scheduling payment operation, mandates)

`@jeswr/personal-agent/pilot` re-exports every moved module from its old path, so existing
callers and tests are unchanged. Each module is reachable by path, for example
`@jeswr/agent-reference/runtime/agent`.

## Platform

Engine code imports Node built-ins, `Buffer` and `process` through
`src/platform/index.ts`, which re-exports the native Node objects. Use
`packageFile(name)` for bytes and `packageText(name)` for UTF-8 text from
bundled files, with paths relative to the package root. The platform seam
test checks import boundaries, Node object identity and bundled file bytes.

The package's `browser` map points bundlers at the compiled browser platform.
It provides the engine's byte operations and synchronous SHA-256, HMAC and gzip.
It accepts Ed25519 PKCS#8 DER private keys, derives public JWKs and DER SPKI, and
signs byte arrays with `sign(null, data, key)`.
The browser requires a secure context for `crypto.randomUUID()`. Browser byte allocations
are zero-initialized. Gzip verifies member framing, CRC and size, and checks the decompressed
size against `maxOutputLength` before allocating the output. A DEFLATE measuring pass
sets the output size, then fflate inflates into that buffer and the browser platform
checks the resulting CRC. Compressed bytes and the ledger hashes that include them
can differ between Node and the browser.

Browser deep equality covers acyclic JSON-like data, `undefined`, arrays, plain
objects and `Uint8Array`. The browser async store is visible during the synchronous
part of `run`. The runtime detects synchronous re-entry. An asynchronous re-entrant
call waits on the runtime's queue. Browser file, OS and subprocess operations throw.

Run `pnpm run embed` after changing the bundled assets. The generator embeds their exact
bytes, and `node scripts/embed-package-files.mjs --check` checks for drift.

Run `pnpm exec vitest run --config vitest.browser-platform.config.ts` to exercise the
browser platform in Node. The suite checks committed scenario outlines, including the
`pay-an-invoice` baseline, and exercises `AgentRuntime` stop and task-budget behaviour.
The static import graph check covers the package's browser platform and Errand entry
points. Optional SPARQ archive loaders use lazy imports.
The browser map substitutes loaders that report the archives are unavailable.

## Gates, suites and traces

- `suites/` — `SuiteRegistry`: one interface per layer (ids from the explorer model),
  `Configuration` (one suite per layer) with `check()`, and `baselineRegistry()` holding the
  baseline suites and the `BASELINE` configuration. A message declares exactly one
  configuration; `settle()` matches configurations whole, never layer by layer.
- `gates/inbound` — `InboundGate` and `Admission`: integrity, source, authority, terms,
  fitness, then admit or refuse. `gates/outbound` — `OutboundGate.release()`: mandate,
  recipient, disclosure, data terms, limits and approval, then `seal()` for evidence; go,
  ask the principal, or stop. The runtime calls them before release, including protocol messages. Unknown text and
  untyped commitment content now fail conservatively even without trace collection.
- `trust/resolver` — `TrustResolver`: own list, then a root, then the register it delegates
  to; every answer carries its path.
- `trace/` — the `agent-trace/0.1` types, `TraceRecorder`, packet views and `outlineOf()`.
- `reference/` — reproducible runs (fixed test keys, deterministic ids, fixed clock,
  scripted core) of the mortgage flow and its branches.

`pnpm run traces` (after `pnpm run build`) writes every trace to
`traces/<scenario>--<configuration>.json` (plus `traces/index.json`); the Turbo `test` task
runs it first. Scenario configurations run in parallel child processes, one per core
(`--jobs=<n>` sets the count; `--jobs=1` and `--record-outlines` run in one process), and
results are written in the same order as a sequential run. The CLI checks each runnable
default or alternative path against its committed expectation in `outlines/` before
publishing the traces. A missing or empty expectation fails the run. The five maintained
mortgage outlines retain their original array format. A reviewed path blocked because a
proof adapter is not installed also fails the run; `--allow-blocked-adapters` (or
`AGENT_REFERENCE_ALLOW_BLOCKED_ADAPTERS=1`), for environments that cannot install the
adapters, skips exactly the five paths listed in `scripts/blocked-adapter-paths.json` and
fails on any other blocked reviewed path or on a listed path that ran. The runner keeps
each available recording in the manifest and index after checking its pinned SHA-256
and outline. It lists these paths separately from the live runs. Ten joint paths also
have pinned recordings. To update these fifteen, use the matching proof adapters.

Traces carry outcomes, trust-resolution paths, labelled facts and declared stand-ins. New
cases use the core reason registry; the public pilot extension-code union remains available
for compatibility. A signature establishes attribution, not truth or permission.

`compactTrace(trace)` writes the lossless `agent-trace/0.2` form, with digest references
for settlement, packet documents and large layer payloads. `readTrace(value)` accepts parsed
input in either public version and returns inline events after validating and expanding compact
references. Use `readTraceText(text)` for JSON text or UTF-8 bytes so duplicate member names are
rejected before verification. The default limits for both versions are 128,000,000 bytes
(file bytes plus the serialized bytes of each reference occurrence) and 100 input JSON
container levels. Use `maxExpandedBytes` and `maxDepth` to raise them. The committed traces use
0.1. Pass `--compact` to the scenario runner to opt into 0.2.

The trace generators add optional RDF views of stored facts, record entries,
policies and trust entries. Each event's `linked` list contains keys into a
view table. Library runs with `{ linked: true }` include the table inline as
`linked`. Generated traces use `linkedTable` to refer to
`linked/<scenario>--<configuration>.json` relative to `traces/`.
The main path and branches of a scenario share one table for each configuration,
using `baseline` for the default. Each table stores the JSON-LD, context and
Turtle under the SHA-256 of the JSON-LD text. Use
`node scripts/run-scenarios.mjs --scenario=<id> --no-linked` to regenerate
the original trace format.
The runner prints a line as each scenario configuration ends. One that takes longer than ten
minutes stops the run and is named in the error; set another limit with
`--scenario-timeout=<seconds>` (0 for none). Recording has no limit unless you give one.

The runtime builds the view graphs only when requested, and the recorder
serialises them after the run.

Publishing a trace group takes an exclusive `linked/<scenario>--<configuration>.json.lock`
file and removes it when publishing finishes. If a process is killed
and leaves a lock, confirm the writer has stopped, remove the lock, and rerun
the group. A concurrent writer for the same group can retry once the lock clears.

Experimental. Synthetic parties and data only; both sides of every exchange run this code.

<!-- AUTHORED-BY Codex GPT-6 -->

The data engine loads JSON-LD profiles (`agent-profile/0.2`) and scenarios
(`agent-scenario/0.2`) from `profiles/<id>.json` and `scenarios/<id>.json`. Both
use the pinned [scenario context](vocab/context/scenario-v1.README.md). The engine
checks the envelope before applying the existing runtime validators. Legacy 0.1 files
without a context still load. The published JSON Schemas in `schemas/` add the 0.2
envelope to the same Zod definitions.

`readCaseGraph(path)` from `@jeswr/agent-reference/engine/load` reads the RDF graph
separately with the bundled contexts. Run `node scripts/check-fixtures-jsonld.mjs` to
check the authoring terms and `node scripts/migrate-fixtures-jsonld.mjs --check` to
verify the engine-object digests.
Data imports include the `.json` suffix, for example
`@jeswr/agent-reference/scenarios/probing-counterparty.json` and
`@jeswr/agent-reference/profiles/mortgage.json`. The data export patterns are
`./scenarios/*.json`, `./profiles/*.json`, `./schemas/*.json` and `./outlines/*.json`;
code such as `@jeswr/agent-reference/scenarios/common` resolves to the built module.
`runScenario()` runs the main path and each branch in a fresh synthetic world,
using real runtimes, signatures and gates. Library runs use the inline expectations for
the default selection and the committed outline files for alternatives. Callers can
provide an `expectedOutline` reader, for example when running an alternative in a browser.
`pnpm run scenarios` writes runnable traces and `scenario-runs.json`, which also
names every blocked path and its reason. After an intended behaviour change, explicitly
record expectations with `pnpm run scenarios --record-outlines --scenario=<id> --configuration=<id>`
and review the outline diff before committing it. Use `--configuration=baseline` to select
the default path group.

Scripts use literal JSON and whole-value references such as
`{ "$ref": "steps.request.conversation" }`. They can start exchanges, route
messages, propose replies or synthetic effects, answer approval requests, introduce
hostile mutations, record readings and check records. They cannot write gate events.
Branch `change` objects merge into the scenario; arrays replace. The engine rejects
unsupported suites and legacy DER declarations instead of substituting another check.
Thirty-one paths run from data, including every branch of the first ten catalogue cases
and all five mortgage references. Only the separately named hidden-validity proof remains
blocked: ordinary selective disclosure cannot prove a predicate about a concealed date.
The mortgage reference entry points load the data engine; their complete maintained
outlines are unchanged. Public mortgage operation handlers remain available and supply
the closed checked implementations installed by the scenarios.

If an opening proposal or invocation needs approval again during `submitApproval()`,
the result has disposition `pending-approval` and carries the current `pendingApproval`.
Its `actionDigest` still identifies the exact action. A host can enable
`retainApprovalPrompts` to store the question with the pending action and its scope.
`runtime.approvalPrompt(digest)` returns the question only for the current saved hold.

Free text is detected recursively through the vocabulary's types and closed values.
Unknown strings remain text, wherever they occur. Vocabulary paths use `*` for one
member or index and `~1` for a literal dot in a key. Optional `claimType` labels
identify data required by a purpose. Each task keeps the items its core actually
sees, including memory reads and principal instructions; callers should declare
`gates.taskId` when several conversations belong to one task. Unscoped fetched
items conservatively affect every task. Text that fails the context rule is held
before the outbox and requires a single-use approval of its exact message digest,
when the signed mandate permits asking. `recordReading()` requires a declared core
and records its signed implementation statement, original digest and model authorship.

<!-- AUTHORED-BY Codex GPT-6 -->
Installed handlers may supply a `contentProfile` with explicit vocabulary, purposes,
known identifiers and reliance rules. The runtime snapshots it before calling the core.
An identifier declaration accepts only identifiers already in the installed profile,
verified conversation history, task context or runtime mint registry. An arbitrary IRI
remains free text. `mintIdentifier()` and a handler's `identifierFor()` register their
results; principal instructions may include structured task data in `instruct(text, data)`.
A protected compound term needs an installed signature verifier, strict schema and
vocabulary for its claims; a signature alone does not type prose or grant authority.

### Prose replies

To opt an operation in, set `contentProfile.proseReply.maxBytes` on its handler.
Pass `sendMessage(conversation, { kind: "reply", inReplyTo, digest, text, intent })` the
admitted step's `messageId` and `messageDigest` as `inReplyTo` and `digest`. The intent must name
the conversation, peer party and operation. Set `intent.parameters.inReplyTo` to the same
message ID and `intent.parameters.contentDigest` to `digestContent(text)`.

A purpose must list `message:invoke` in `contentProfile.purposes` for a reply to go without
approval. The request being answered then needs no usage terms of its own, as long as it stated
none (UNS-9) and the reply goes only to its sender. Terms count where the protocol puts them:
an offer or acceptance, `terms`, `termsDigest`, `agreement`, `basis.agreement`, `input.terms`, and
terms attached to an item in the body. If an operation's messages carry terms elsewhere, list the
paths in `contentProfile.termsAt`, for example `["input.item.usagePolicy"]` (`*` stands for any
member). Anything at one of these positions, readable or not, means that the reply is held.

The runtime builds and signs the delivery and its `text/plain` content part. A reply
completes a plain invocation. Under an agreement it fulfils only the outstanding request.
The conversation's idle limit governs when a reply can be proposed, and a replacement
challenge may impose a shorter deadline. When the disclosure check asks the principal,
approval binds the whole held document. Approval must arrive within the held document's
validity window. When the mandate permits the action only with the principal's own approval,
the principal gets one question for the action and the document. It shows the exact text, the
recipient and each rule that asks, and one yes releases that one reply. A payment, a bound
effect, a rule with named approvers or an exceeded limit still returns `approval-required`
without creating an approval request.

<!-- AUTHORED-BY Codex GPT-6 -->

Brief 11 adds closed derived-data templates in `src/derive/rules.ts`: `sum`, `count`,
`min`, `max`, `annualise-consecutive-months`, `ratio`, `threshold`, `all-of` and `any-of`.
The schema publishes their parameter shapes. Inputs use admitted claim types (numeric or
boolean `value`, or a monthly series); `field` selects a series measure such as `gross`.
Aggregates require a signed completeness claim naming `forClaim`, `complete: true` and
an exact `period`. Source aliases come from profile `sources`. Rules can name another
rule's output; cycles fail at load, and derivations have a maximum depth of three.
`derive()` supplies only the rule, subject, purpose and assurance: the runtime selects
inputs from its own task memory. `by-source` additionally requires a host-installed
`sourceKey` pinned to the source party, and every input must be that source's own claim.
`proved`, `joint` and `attested` scenario assurances remain blocked.

Joint sessions fixed before signed questions were added must be restarted after upgrade.
A changed session binding returns `replay-conflict`. Previously admitted outputs keep
their stored evidence. Presenting a legacy joint result again requires a fresh computation
with a signed question and one identity-signed input attestation per holder.


Profiles can declare agreement-bound `assessments`, `personDecisions`, claim-level
`corroboration`, and own-list-only `trust`. Assessment discard removes payloads and accepted
support while retaining context tombstones and restrictions; retained outputs keep their
terms. Signed mandate permission rules may add `approvals` and payment `limit` objects.
Role statements use `organization.role`, `subjectKey`, `organization`, `role`, validity
and `status`. Organization approvals are exact-action signatures by independently pinned
staff keys, counted against admitted directory roles. Requester identity is supplied by
the authenticated task host or verified conversation, never by a core-chosen parameter.

Payments use action `pay` with structured payee, amount, currency, reference and optional
account. Account instructions need an admitted `payee-account` binding and sharing terms.
The actual instruction and adapter parameters must equal the authorized payment. The
runtime reserves integer minor-unit totals in its atomic state snapshot before release.
A mandate permission may also set `termLimits`: the highest value of each named term in an offer
that the agent accepts. This is an opt-in extension of this engine, not part of a published mandate
profile, and an engine without it refuses such a mandate. The terms are read from the admitted offer
that the `accept` names, never from the action's parameters. An offer over a limit is refused with
`limit-exceeded` and nobody is asked; a term that is missing or in another unit never passes. The
limits are checked again when a waiting or queued `accept` is released. A queued `accept` over a new
limit stays in `undeliveredOutbound()`, where hand-off is tracked: each attempt to `transmit` it is
refused and recorded. Under commitments 0.2, `recover()` leaves it out of what it returns and
records the stop each time, unless an earlier check, such as a missing status answer, already holds
it back. It records a stop only for an `accept` that it would otherwise send again, so not for one
that the peer has already acknowledged, and it sends the peer nothing about the stop. Under 0.1, `recover()` never returns a queued `accept`, so only the attempt
to send it records the stop. If a later mandate allows the terms and the offer is still valid, the
`accept` can leave. If the mandate that was in force is not loaded, no queued `accept` leaves.

A question that was open when a limit became tighter stays open until its own deadline, but nobody
else is asked. A valid answer from somebody the current mandate still names is recorded. With the
last answer that the mandate requires, the step stops with `limit-exceeded` and the question closes.
If a wider mandate comes first, the answers can release the `accept`. An owner's no is recorded as a
decline, also when the offer is over a limit.

A peer that is refused is told only `not-authorised`. `StepResult.peerReason` carries that code
beside the owner's own `reason`, and a host must give a peer no other. There is one exception: under
commitments 0.2, or for an offer that can be compensated, a successful `accept` carries the signed
mandate as evidence of authority, so that peer can read the limits in it. Don't set a limit there
that the peer may not learn.

Known limits, in which no `accept` over a limit leaves:

- If the step also needs the owner's yes for another reason, the last named answer makes the engine
  ask the owner, although the limit already rules the step out.
- The owner's yes closes a question that still waits for named answers. A wider mandate can't use
  that question later.
- With a mandate credential, a withdrawal that only the credential's status shows is reported later,
  or as `limit-exceeded`.

If the exact `accept` was already sealed and held for approval, for instance of the papers it
carries, a stop sends nothing: the peer gets no notice, and its offer lapses at its own deadline.

The payment, corroboration and pinned-list cases use distinct, signed local configuration
identifiers. Their filename suffix `--baseline.json` is retained for artifact compatibility;
the trace header and index name the actual configuration. These are fictional local
implementations; the bank records submission, without claiming settlement.

Scenario steps also support `derive`, `assess`, `organisation-approve`, `trust-decision`
and data assertions. A scenario, a configuration or a branch can supply `profileChange` to
vary receiver policy. That change is part of the policy under test: the trace lists it in
`generated.profile`, because `profiles/` holds only the unchanged profile. The trace also
lists there what a settlement suite or the DID naming scheme substitutes in the profile. An
assertion inspects runtime results; it cannot supply a gate verdict. Profile `standIns`
lists local replacements and is copied to the trace header. See `ENGINE-REPORT.md` for
coverage, interpretations, exact-outline comparisons and the intentionally blocked proof.

Anonymous public queries additionally exclude open numeric/date slots and core-selected
conversation IDs. A caller that needs variable personal parameters uses a represented,
authorized action. Existing snapshots without the generated-conversation marker fail
closed for new anonymous continuations rather than treating a remembered identifier as
proof that its original selection was safe.


<!-- AUTHORED-BY Codex GPT-6 -->
Brief 12 adds the following bounded capabilities without new dependencies:

- Signed messages may contain text or raw-byte `content` parts with IDs, media types and raw-byte
  digests. They enter context as unstructured data, never instructions. `readContent()`
  supplies one immutable part to a host-installed reader without runtime capabilities and
  keeps only the types/closed values declared by profile `readings`. Readings retain
  `model-output`, the reader's signed implementation and the original digest. Required
  action claims supported only by unaccepted readings ask their provenance source for
  structured form. Inherited terms and principal-facing reading labels remain mandatory.
- A signed mandate's `standing` rules can allow an emergency read of named items for a
  current, register-attested clinician with a signed emergency declaration. The declaration
  is a self-report. The actual authenticated request and output must match the named scope.
  Each release creates durable principal/contact notification duties; the runtime discharges
  them through signed, gated messages and records missed deadlines, including after restart.
- `LocalResourceHolder` implements reader/item/purpose/expiry-bound signed grants and
  authenticated, recorded reads. The receiver admits holder-signed statements under both
  grant and original terms. Sending a reference discloses every item its grant names.
  Health-referral uses `by-reference-local-holder`, explicitly replacing the catalogue's
  Solid store; it implements no Solid access-control protocol.
- Organization policies install a document resolver, registrar, required operation roles,
  action kinds, required-status claim types and maximum status age. Current registrar-signed
  documents restrict introduced organization/agent keys. Organization-signed mandate
  credentials and issuer-signed status lists establish current scoped authority. Supplier
  onboarding uses a local resolver, with no live DID-method claim.
- `mandateStatusAnswers` in an agent's `gates` options turns on the signed status answer of
  `mandate-signed` 0.2. Each mandate names a `statusPlace` (an `https` address with no
  userinfo) and can give a `statusKey`, a public JWK. An answer verifies with that key or with
  the key that signed the mandate, and no other. Its `issuer` is always the principal; the
  JWS `kid` says which key signed. A mandate is refused when its status key is a key the
  checker knows is the agent's: the one the mandate names, one the agent signed with, or one
  pinned for it.
  - What is checked: each propose, accept, invoke and deliver message, received or sent, and
    each action the agent's own gate authorises. The status is fetched for that message or
    action, fetched again when a hold ends or a failed record write recovers, and judged once
    more, without waiting, right before the message is handed over or the effect runs. A
    delivery therefore shows the deliverer's mandate, to whoever asked. Ending access that the
    agent gave needs no status.
  - A later message rests on the mandate accepted earlier in the conversation. Another one
    shown with it takes over only when it passes the whole check for the message and also
    covers the operation the conversation is about. A new statement that carries the same
    mandate does not show another one. Either must name the key that signed the message. An operation that requires a representation of its own always needs one that
    passes. What a mandate covers is read from the principal's signed representation statement,
    not from the rules inside the mandate. A receiver does not compare the two.
  - A receipt, or another message with no lasting effect, asks nobody and is not judged by a
    status answer, so an answer that has expired since does not matter. It is refused only
    when a withdrawal of its mandate was verified and saved (for good), or can no longer be
    ruled out because more were withdrawn than are kept. The trace then does not say that the
    mandate is in force.
  - The specification does not fix the written form of a status answer, of `statusKey` or of
    `statusPlace`, nor what counts as an action with lasting effect. The forms here are this
    package's own, so another implementation of 0.2 cannot be expected to read them.
  - A lasting message on someone's behalf with no mandate shown, now or earlier in the
    conversation, is `indeterminate` (`lookup-failed`). Turn the option on for agents whose
    peers all use version 0.2.
  - `submitMandateWithdrawal(withdrawal, mandate?)` takes a signed withdrawal directly, of the
    agent's own mandate or of one that another party showed. From then on nothing more leaves
    or is taken under that mandate. A withdrawal of a mandate the agent has not kept counts
    only when the mandate is given with it; otherwise the call returns `false` and keeps
    nothing. A withdrawal of the own mandate also ends a wait for a status place. The call
    returns after the turn that is running, or at once from inside a turn. A withdrawal counts
    whatever time of making it states, and also when its mandate has not started yet. It must
    not have expired. An answer that says in force and is dated ahead of the clock is not used.
  - Withdrawals are kept until the mandate's end date: 64 for each pair of principal and agent.
    Past that, no mandate from that principal for that agent is in force (`lookup-failed`)
    until the last of the ones not kept has ended, so none comes back. The principal's other
    agents are not affected. Withdrawals for this agent itself, by its own principal, are all
    kept. There is no limit on how many agents a principal can name, so a host that passes on
    withdrawals from outside should limit how many it takes.
  - Use `checkedOutbound()` to list messages to hand over. `undeliveredOutbound` cannot ask, so
    it leaves out lasting ones. A place that is slow or fails holds back its own messages only.
  - The host's resolver does the fetch, of an address that the other party chose. It MUST refuse
    private, loopback and link-local addresses (also after redirects and name resolution), stay
    on `https`, send no credentials, limit redirects and cap the size of an answer.
    `@jeswr/guarded-fetch` does this when the host adds no credentials to the request.
  - Limits: one answer may take 5 seconds (`timeoutMs`). In each sender window (60 seconds) the
    package makes at most 120 fetches for one other principal and 600 from one host. That
    principal's places can keep the agent waiting for at most 30 seconds of it in total
    (`maxWaitPerPrincipalMs`), and one place that fails or times out for at most half of that.
    Waits at the same time count once. Waits that end in an answer count towards the total only,
    so a place that takes 300 ms can be waited for about 100 times in turn. A fetch over a limit
    is `lookup-failed`. The agent's own mandate has only the limit of 5 seconds for each answer.
  - Known limits: messages wait for a status in turn, so the slow places of several principals
    add up, each to its own total: four principals can together take two minutes. The limit for
    a host is shared, so several principals who name the same host can use it up for one
    another. Their messages are then `indeterminate`.
  - Not covered: these do not check a status. `storeInEvidencePod()`, `readByReference()`, an
    incoming request for a named approval, an approval received from another agent
    (`submitOrganisationApproval()`), `derivationRelease()`, `proveDerived()` and
    `signJointInputAttestation()`.

  Without the option the runtime keeps version 0.1 and refuses a mandate with either member.
  The `mortgage-status-answer` scenario shows it.
- `issueSelectiveCredential()` signs salted claim digests using existing JWS/SHA-256.
  `presentSelective()` reveals selected disclosures; integrity, source, fitness and outbound
  disclosure checks inspect those actual claims. API salts use cryptographic randomness;
  reproducible fictional fixtures use fixed salts. No hidden-value proof or unlinkability
  is claimed.

Mortgage data additionally installs closed handlers and purpose-bound stores and can
perform challenge retries, source issuance, agreement invocations, store requests,
profile-bound assessments and consent-bound underwriting handovers. The underwriting
release checks the real consumer agreement, exact onward fields and current store item
revisions; transmission rechecks its protected outbox condition. Assessments record an
output receipt and input digests without retaining an extra assessment copy of the inputs.
The shared source store continues to enforce its separate agreed retention/grants.

<!-- AUTHORED-BY Codex GPT-6 -->
Brief 14 makes `actionClaims` apply to inbound operations as well as outbound actions:
use an operation IRI in `action` for an inbound requirement, or an action name such as
`read` for an outbound requirement. Fetched-statement `admit` steps may name their
`operation`. A required claim rejected for a curable source or fitness failure produces
`ask-more` with a gate-built replacement-evidence challenge. The statement stays out of
facts and core context; later dependent actions retain its rejection reason. Unknown
terms, including unmatched prohibitions and duties, never count as permission.
Actor-keyed profile `termsAcceptance` entries list the purposes a principal accepts in
an incoming request's offered `input.terms`.

A profile can name self-statement kinds in `personMayRelyOn` for a person's exact-action
reliance decision. The gate holds the unadmitted statement separately, shows its author
and the absence of anyone vouching for it, and asks at limits-and-approval with
`method-not-accepted`. A yes binds both the action and statement digests and is consumed
once. Payment and unrestricted disclosure dependencies fail at load. Catalogue
comparison uses the first non-pass/admit/go decision, equates inbound `refuse` with
catalogue `stop`, and keeps later decisions in manifest `consequences`.

<!-- AUTHORED-BY Codex GPT-6 -->
## Solid alternatives and remaining work (Brief 26b)

`mortgage-main` uses the existing configuration matrix for the following alternatives.
Each executable main path passes confinement and has a configuration-only failure branch.

| Configuration | Execution | Failure |
|---|---|---|
| `transport-solid-inbox` | Receiver-description discovery, authenticated POST, receiver listing and read of the original signed bytes. | Changed stored signature: `integrity` / `bad-signature`. |
| `accountability-pod-mirror` | Sam's signed release evidence reaches independent, principal-controlled storage before outbox publication. | Provider unavailable: `evidence` / `record-unavailable`; release waits until recovery. |
| `identity-webid` | Safely fetched Controlled Identifier Multikey profiles, bound to independently signed register thumbprints and key lifetimes. | Changed profile key: `integrity` / `sender-key-mismatch`. |
| `data-access-by-reference-solid` | Sam grants Read on the balance statement and releases a signed pointer. The lender admits the delivery, then reads and checks the statement. | Folder grant: `disclosure` / `excessive-scope`. Read after withdrawal: `source` / `not-authorised`. |
| `usage-control-solid-access-control` | Builds on reference access. The signed evidence terms and agreement govern the translated WAC grant, which records its permission provenance. | Write mode in the translation: `data-terms` / `prohibited`. |

Hosts can read `runtime.hasRecordMirror` to check whether a mirror is configured.
For a non-pointer release with a mirror, the gate flushes `message-release-intended`
and other staged evidence before inserting the outbox entry and recording `message-out`.
The runtime removes the queued entry if the release decision fails to record. The
ledger can retain attempt evidence, including a `message-out` row from a failed
decision. Once `go` is recorded, the outbox entry and response link survive a
presentation error. The error still reaches the caller.
Recovery during the final flush keeps the same gate run open for mandate audit, and
that run then holds no verdict about the wait.
The audit counts `go` as the release decision and reports releases with no action
or ambiguous message evidence as unjudged. This includes releases with another
authorisation recorded between `message-out` and `go`.
A message whose rule names approvers counts as inside only when it names exactly the answers
that the rule counts. If the role of an approver was withdrawn after the release, the audit
can report that release as `indeterminate`: the withdrawal is kept without the time it came in.
If recovery fails, the gate closes the run with `ask-more` and withholds the message.
The local release record reaches the mirror on a subsequent flush.

The shared storage is a fictional provider with its own signing key, WAC on each supported
HTTP operation, guarded in-process fetches and an operator-visible read log. Its request
authentication is an explicitly fictional signed-request format, not Solid-OIDC. WAC
cannot express expiry or downstream purpose: expiry needs an enforcing withdrawal
mechanism, while purpose and copying restrictions remain terms. The mirror has no
persisted background recovery service, and the WebID resolver has no historical-key
archive. These limits and the specification disagreements are detailed in
[the Brief 26b report](ENGINE-REPORT.md#brief-26b). All parties and data are fictional;
no live network, storage account or settlement service is used.

<!-- AUTHORED-BY Codex GPT-6 -->
## Meaning and reliance alternatives (Brief 26e)

These `mortgage-main` configurations use the same matrix. The five executable main
paths pass confinement; each has its own failure branch and refusal tests.

| Configuration | Execution | Failure |
|---|---|---|
| `meaning-registry-lookup` | A signed, directed employment-code mapping from an accepted publisher retains its original statement and mapping provenance. | Unaccepted publisher: `fitness` / `unsupported-term`. |
| `reliance-corroboration` | Independent payroll and bank observations agree for the same subject, currency and period within a stated tolerance. | Shared root record: `fitness` / `evidence-missing`. |
| `reliance-stated-confidence` | A source-signed measurement is read as statement-level DQV with its method and calibration. | Uncalibrated model estimate: `fitness` / `confidence-too-low`. |
| `reliance-quality-certificate` | An accepted certifier covers the index, dataset, product category, policy and time. | Other category: ordinary freshness rejects the stale record; the other valid record is admitted. |
| `meaning-negotiated` | A fictional platform records the proposal, agent acceptance and both principals' signed approval for this exchange. | Agent agreement alone: `disclosure` / `approval-required`. |
| `meaning-plain-language-upgrade` | Not run. The signed runtime lacks an opening prose email, description advertisement and persistent upgrade boundary. | The declared prose-evidence branch is blocked, with no trace. |

Mappings, calibration observations, certification and deliberation are explicitly
fictional, separately keyed sources. Bank salary credits equal the synthetic gross
payroll amounts; no gross-to-net conversion is claimed. Confidence methods and certificate
policies are source assertions. The platform supplies no real approval interface.
Published mapping-version pins and deliberation records live for one agent run; durable
registry governance and a prose-to-structured negotiation boundary remain unfinished.
The DQV graph is the gate's typed view of preserved signed evidence metadata; its local
annotations are defined in [meaning-reliance.ttl](vocab/meaning-reliance.ttl). Changing
the existing evidence wire format remains the message-model lane's work. See
[the Brief 26e report](ENGINE-REPORT.md#brief-26e) for scope, stand-ins and validation.

## Identity and authority alternatives (Brief 26c)

These mortgage cells use the existing configuration matrix and configuration-scoped branches.
All providers are fictional and operate in process. Detailed limitations, local protocol
choices and validation results are recorded in `ENGINE-REPORT.md`, Brief 26c.

| Configuration | Mortgage status | Its own failure |
| --- | --- | --- |
| `authority-mandate-credential` | Runs; principal-signed suspension and revocation lists, checked at action/release and by the receiver. | Suspension stops Sam's gate first; the lender separately refuses an authentic packet already in transit, `mandate-withdrawn`. |
| `identity-did` | Runs; explicit `did:web` methods, Multikey documents and independently signed key commitments. | Unlisted `did:key` actor, `unsupported-configuration`. |
| `identity-email-endpoint` | Not run; mailbox-control proof is absent, and the added approved email workflow conflicts with ordered identity confinement. | `mailbox-reply-as-evidence` is declared and blocked; no prose is promoted to payroll evidence. |
| `identity-anonymous` | Not run; product search is already anonymous, but the existing lender-register lookup has no signed exchange. | `anonymous-asks-for-more` is declared and blocked. |
| `authority-authorization-server` | Runs; principal-approved, actor/key-bound rich authorization grant, lifted into the actual ODRL mandate. | Server-signed grant with no actor, `representation-invalid`. |
| `authority-agent-registry` | Runs; fresh signed registration binds principal, actor key, status and operation scope. | Product-search-only registration, `representation-out-of-scope`. |

The four running main paths pass confinement and retain the face-check step-up and paid
journey ending. The DID resolver is a closed fictional-host subset, without rotation or
historical resolution. The grant and registration formats are explicit local profiles of
the supplied sketches. Neither blocked cell publishes a trace. No live OAuth, mailbox,
DID host, registry or status service is claimed.

<!-- AUTHORED-BY Codex GPT-6 -->
Brief 26d runs the mortgage under Data Integrity, scoped own-list trust, selective payroll
projection, origin-hosted products, a transparent product index, presented OpenID Federation
chains and a principal’s minimum reputation score. Each uses the existing configuration
matrix and configuration-only failure branches. Transparency receipts use RFC 9162 hashing
with explicitly declared JSON/JWS stand-ins for SCITT COSE. Selective payroll reveals annual
gross income and employer while withholding monthly inputs and the private insurance number;
it remains linkable and uses the existing local disclosure mechanism. Origin observations
are unsigned, fetched only at register-bound addresses and cannot be forwarded as evidence.
The two recorded branch disagreements and the supported protocol subsets are explained in
[ENGINE-REPORT.md](ENGINE-REPORT.md#brief-26d).

## Embedding the runtime

Import the runtime, memory stores, signing helpers, direct carriage, tracing,
and scenario handlers from `@jeswr/agent-reference/host`.

Before creating a runtime, load its saved JSON snapshot and ledger entries.
Pass the snapshot to `MemoryStateStore.from(snapshot)` and the entries to
`MemoryLedger.from(entries, { expectedHead: head })`. The ledger verifies the
chain and requires the saved head to match its last entry. Each runtime save
records the ledger head in the state snapshot. Runtime creation refuses a restored
ledger if that snapshot has a missing or different head. On the first run, create
empty stores with `new MemoryStateStore()` and `new MemoryLedger()`.

Hosts that track final delivery verdicts can pass a local `admissionReceipt` to
`receive` and the corresponding `isAdmittedReceipt` predicate to `admittedFacts`.
Recall selects the latest confirmed revision per statement ID in the configured
task. Supersession takes effect when the original winning delivery or a delivery
of the same winning revision for the same task and purpose is confirmed. Erasure
removes the winning payload and retains the revision digest and receipt as evidence
of supersession. A refused delivery or a refused tie preserves earlier confirmed
facts for recall. With `includeSuperseded`, callers also get confirmed facts held by
precedence, marked with `supersededBy`. Legacy ID-only holds stay in force because
the winning revision can be absent from the retained task history.

The gate records revisions held before core exposure in its precedence history.
Outbound context checks use the items that entered core context, including
previously exposed revisions that were later held by precedence. A `describeFor`
hook reads the original evidence array. A `describe` carries only evidence that its sender's
mandate lets go without a question, so the hook must answer without the rest: evidence
that needs approval comes with the `propose` or `invoke`. Its held revisions enter outbound context
with their source terms, including when a checkpoint omits the optional `accepted`
field on the hold. The checkpoint records the exposure on the existing hold, which
continues to withhold that revision and older revisions of the same fact from the
active view. On reopen, the runtime can recover exposure from a retained signed
`describe` and its matching core context entry. Older snapshots that already stored
held revisions as core context keep their existing context checks.

After a step finishes, check that the head in `state.snapshot()` matches
`ledger.head()` before writing the checkpoint. Save the snapshot, the new
entries from `ledger.entriesSince(lastSavedHead)`, and the head together in
one host transaction. Use `LEDGER_GENESIS` as the cursor before the first save.
`state.revision` starts at zero on construction or load and increases
on every save, even when the JSON text is identical. Compare it with the value
at the previous checkpoint to decide whether the snapshot needs writing.

A successful mandate reload checkpoints its version and policy digest. At startup,
the same mandate id must present the saved version and digest or a newer version.
The authorization-server grant loader runs at startup. A runtime using this loader
returns `authorization-grant-reload-unsupported` from `reloadMandate`.

The mandate adapter uses the shared ODRL constraint comparator to apply `pay`
recipient constraints to the payee established by the signed offer. The selected
policy engine receives the scoped policy.
An unknown payee satisfies the recipient part of a prohibition and cannot satisfy
the recipient part of a permission. The built-in ODRL engine uses the first
matching permission in the selected policy, in mandate order. Put a store rule
ahead of overlapping general pay rules if its limits should govern the payment.

The hash chain is unkeyed. It detects corruption. Someone with write access to
storage can deliberately change the data and recompute the hashes. Detecting the
rollback of an older state, ledger and head restored together requires a monotonic
counter kept outside browser storage. That work belongs to host persistence (60-06f).

## Durable evidence ledger

The runtime batches inbound rate-limit refusals for the next checkpoint or normal close.
The refusal list keeps the latest 64 entries, each with a timestamp and a wire digest
when available. The batch also records the total and how many entries were dropped.

When `AgentRuntime.create` opens a file ledger with an uncommitted suffix, it leaves
the file intact for inspection. A writer can call `runtime.recoverRecord()` at startup
to verify the saved prefix and durably remove the suffix. The first record write
performs the same recovery automatically. Recovery throws if the saved prefix fails
verification. Deferred startup records are appended on the first record write.

`FileLedger` writes new segments as N-Quads. Each entry occupies a named graph
identified by its existing chain hash. The hash still seals canonical JSON.
Existing JSONL segments are read as JSONL, including appends to an existing
current segment until its normal rotation. The configured file name can keep
its `.jsonl` suffix. Use `readLedgerSegment(path)` for one file or
`FileLedger.entries()` for the retained ledger. The `segmentFormat: "jsonl"`
constructor option creates legacy segments for compatibility tests and hosts
holding a rollout. By default, opening or reading a ledger rejects an incomplete
append. A writer with a separately saved checkpoint can open
`new FileLedger(path, { allowIncompleteTail: true })` to read through the last
complete entry of the active segment. Appends are blocked until recovery verifies
the saved checkpoint and removes the tail. This covers N-Quads blocks interrupted
at a quad newline before the final hash line. Malformed complete rows and
incomplete archived segments still fail parsing. A terminated quad with the
entry's own hash and a damaged terminator is corruption. Use
`FileLedger.entries({ allowIncompleteTail: false })` to require a complete active
segment when reading an instance opened for recovery.

By default a `FileLedger` keeps a bounded number of segments and prunes by count. An agent
opened with `recordPolicy: { period: "P30D" }` keeps its ledger by the record policy of
accountability profile `local-ledger` 0.2 (AC-4a) instead, and publishes that policy in its
signed description. The period is in whole days, at least 30; add `timeForClaims` when the
domain profile gives one. Nothing is then pruned by count. The host asks for removal with
`removeExpiredRecord`, which removes the oldest whole segments whose entries have all ended
their period and are not held. `keptPoint(entries)` returns the point the rest verifies
from. Entries that recovery takes off the chain are set aside in
`<path>.uncommitted-<seq>-<digest>`, which the host owns. The `record-policy` scenario shows
all of this.

Some things keep entries for longer, and the host can end most of them:

- An agreement in effect holds every entry that concerns it. `agreementsHoldingRecord` lists
  those that hold entries now, and `recordAgreementEnded` records that one ended as its terms
  state. Some entries name an agreement whose formation the record does not show, such as a
  payment that gives only the digest of the terms. It is listed with `formed: false`, holds
  the entries that name it, and is ended by that name.
- A conversation without a closing entry is taken as closed at its last entry once the period
  has passed. `closeConversation` closes one at once, and its entries' period then runs from
  there. It takes no further message until the state drops it, as it drops old closed
  conversations. A message that the gate admits under the same name after that opens it again,
  and its period runs from its last entry. A message the gate refuses, from anyone, neither
  opens a conversation again nor makes one last longer.
- A range filed with a forum is held until the forum's own admitted decision on that claim,
  whether or not the decision settles who was at fault. The reference forum decides a case once
  and its decision statement has no way to say that it is interim, so every decision is final.
  If the filing is `not-executed`, no
  claim stands behind it and the agent releases the range. An adapter that files with a forum
  must therefore report `not-executed` only when the forum took no claim. After any other
  outcome a claim may exist, so the range stays held. If the forum refused the claim without a
  decision, or an uncertain filing turns out to have failed, `recordClaimClosed` ends the hold.
- `holdWitnessReceipt` keeps a receipt that another party signed. It carries on into the kept
  point while a remaining range relies on it.

What to know before turning this on:

- It can't be undone. An agent opened later without the option publishes the policy its record
  states and keeps to it, also after the entry that stated it was removed. An agent that states
  a new period applies the longer of the two to every entry written before the change.
- Don't go back to a version of this package from before the option. That version still opens
  the ledger until it holds an entry or a kept point of a kind the version doesn't know, and
  until then it prunes by count, which deletes entries before their period ends.
- The record does not show which claims were filed before the option was first used. So the
  first time an agent with an existing record is opened with it, the host has to pass
  `earlierClaims`: the signed claims and answers it filed with a forum that are still open, or
  an empty list. Without the list the agent doesn't open. The ranges are then held like any
  other. A claim left out is not held, so check with each forum first. The list can stay in the
  options: a claim the record already shows is not entered again, and a claim about a record
  the agent kept before holds nothing in this one.
- Periods are measured on the agent's clock. A clock set forward can remove entries early, so
  use an authenticated time source. An entry dated after the clock's time, even a single one
  written while the clock was wrong, stops all removal until that date.
- `verifyLedger` checks the hash chain and nothing else. It does not show that entries were
  kept for their period: whoever operates the agent can write a kept point of their own over a
  shorter record. A verifier that relies on the statement in force at the kept point has to
  check the signature in the kept activation entry (AC-14). Only a receipt that another party
  signed shows that a removed point was once in the record.
- What the part of the agent that proposes actions writes with `ctx.record` never holds an
  entry, closes a conversation, or ends an agreement or a claim. With the option on,
  `ctx.record` refuses the types that only the gate writes, and it names the conversation it was
  called in. An agreement's name inside a peer's content holds nothing.
- `src/mechanisms/record-kinds.ts` says for each type of entry whether it belongs to a
  conversation. Some name it by the digest of a message, an action or content that another entry
  places. One written while a message was still being examined names none, is kept as long as
  the conversations it could belong to, and extends none. An entry that should name its
  conversation and doesn't, which records written before the option contain, counts as a
  further entry of every conversation it could belong to. A test fails for a new type of entry
  until it is classified there.
- Removing entries from a record with a `recordMirror` is refused. The record policy of
  `pod-mirror` is not implemented.

The store ontology and SHACL shapes are published in `vocab/answerable-stores.ttl`
and `vocab/answerable-stores.shacl.ttl`. The separately pinned
`vocab/context/store-v1.1.jsonld` context is for display. It imports
`vocab/context/store-v1.jsonld`, which is unchanged so that views written before it read the
same, and adds the gate attribution terms (awp's `recordAction` is `recordActionId` there,
because store/v1 protects `recordAction` as `odrl:action`). `vocab/context/store-v1.2.jsonld`
adds the terms of a counted run of refusals and is used only for a view that has them. All three
are pinned by SHA-256 in `src/wire/store-contexts.ts`; changing a definition needs a new
version. Gate rows record
the clause (`recordRule`) apart from the rule or policy applied (`recordAppliedRule` when it
is an IRI, `recordAppliedRuleId` otherwise), what their digest is a digest of
(`recordDigestBasis`), the one statement a check is about when it is not about the whole message
(`recordStatementDigest`), the offer whose terms a check read (`termsDigest`), and the
configuration the recording agent had in force, from its own
state, never from an unverified message (`configuration-state/none-selected` when it had
none). The engine keeps the scenario
ledger in memory and builds record graphs only when a consumer requests them.

The closed lists of the specification (reason codes, verdicts, outcomes, message kinds,
checks, methods, uses and purposes) are published as SKOS concept schemes in
`vocab/answerable-registries.ttl`. It adds SKOS statements about the terms that
`vocab/answerable.ttl` defines and renames none of them. Layers, profiles and configurations
are described with W3C PROF in `vocab/answerable-profiles.ttl`, and
`vocab/answerable-profiles.shacl.ttl` checks that a configuration names exactly one profile
for each layer. New identifiers are under `https://answerableagents.org/ns/`. The engine
does not load these three files; `test/registries-profiles.test.ts` keeps them in step with
the specification documents and the engine's lists.

A range shows the row of a sent invocation only together with its full signed message. The row
also gives the identifier and digest of the action and the number of the row that let it go. The
digest covers the action's purpose. If the message doesn't state the purpose, a reader who
guesses it can check the guess against the digest. The approval behind the message is in a row
of its own, which the range leaves out.

A range shown to a forum proves less about the implementation statement than the whole
record does. The peer's anchor receipt carries the statement digest that the subject gave
it. The peer cannot check it. `verifyLedgerRange` shows that the entries after the anchor
are sealed under that digest, or under one that an activation entry in the range brings into
force. It does not show that the anchor's statement was ever activated, and it does not
verify the signature inside an activation entry. The forum verifies every disclosed
activation using an actor key it has pinned for the subject's actor and party, so a
subject that signs statements with a separate gate key must have that key pinned too. If
the terminal receipt carries a
statement digest, the forum requires it to match the last entry's. If the anchor receipt
has no digest, entries without a statement pass until the first activation in the range.
See AC-10 to AC-16 in `docs/specs/agent/19-accountability.md`.

## Durable runtime state and trust

`FileStateStore` keeps the configured filename and writes version 2 N-Quads.
The default graph declares the snapshot and its sections and holds a SHA-256
digest of the canonical section, entry, and policy blocks. Each section graph
retains native entry order, with ODRL item policies in named graphs. The digest
is unkeyed and detects accidental truncation or corruption. Anyone who can
write the file can edit its contents and recompute the digest. Local files
are inside the trust boundary. The ledger provides tamper evidence for
recorded events when verified against a trusted head. Version 1 JSON has
no snapshot digest and becomes version 2 on the next successful save.
Startup and offline audit refuse empty, malformed, or incomplete RDF snapshots,
including earlier version 2 snapshots without a digest. Restore a trusted backup
if you have one. A trusted version 1 JSON backup can still be opened and migrated.

File saves compare each entry's JSON text with the previous save and reuse its
N-Quads block when unchanged. Positions can change independently of payloads.
The save verifies that each outgoing block contains complete canonical N-Quads
statements and compares the decoded state before the atomic replacement.
Unchanged blocks reuse their validation. The file and
containing directory are synced around the replacement. Snapshots preserve
runtime-admitted timestamp spellings and escape unpaired surrogates in RDF JSON
literals. Open values can also use RDF JSON when they exceed the named-value
projection limits. Inherited item terms can nest up to 32 levels and expand at
most 8,192 inherited references across the whole RDF snapshot.

A saved message keeps the claim types that the gate found in its body when it was made. Before
the message leaves, and before it is given again as a reply, the gate decides again whether its
purpose and the terms of those claims allow it (CORE-OUT-12). It reads the terms of the items of the
task that the message was made for, also after a restart with another `taskId`. This covers messages
that were saved with their claim types. Those of an earlier version of this package do not name them.

Local files must contain valid UTF-8. Local snapshot files are capped at 256 MiB
and one million quads. Trust files
are capped at 64 MiB. These budgets provide room for the expanded RDF of many
accumulated conversations and signed records, and for a provisioned trust
directory much larger than the pilot fixtures can exercise. Turtle trust parsing
also caps expansion at 128 Mi characters of RDF term text and 250,000 quads,
since a prefix or shorthand can repeat terms without repeating their bytes on
disk.
`AWP_STORE_RDF=1` enables save-time round-trip assertions in the memory store
for tests.

Provisioned trust is written to `trust.ttl`. `readTrustFile` chooses Turtle when
present and uses legacy `trust.json` otherwise. A malformed Turtle file stops
startup even when JSON exists alongside it. `writeTrustFile` atomically updates
the selected format in mode 0600. The daemon uses it under its peer-pin lease.
The existing trust verifier checks the resulting keys and delegations.
Pass `{ defaultLifetimeDays, now }` as the last argument to `introduce` and
`pinIssuer`. Choose a positive whole number of days for a key without an expiry.
The earlier of the stated expiry and this period from review applies. Supply
`now` as a clock function for simulations. Review older introductions without
an expiry again to use those keys.
Turtle preserves identifiers and timestamp spellings admitted by the verifier,
using literals when a named node or XSD date-time cannot carry the original.
`saveAgent` and `saveTrust` return promises so callers can wait for durable writes.

Accepted trust roots have a file of their own, `trust-roots.ttl`, beside `trust.ttl`.
`readRootsFile` and `writeRootsFile` in `src/setup.ts` handle it, and
`src/trust/roots/entry.ts` says what a root must state. An old pin never becomes a root:
`src/trust/material.ts` divides a trust file into policy, local keys and kept evidence, and
roots come only from the roots file. No configuration reads the roots file yet.

With `gates.trustRoots`, the gate refuses an outbound release with `source-unknown` when
a recipient's key changes without a signed explanation. The outbound question is not
implemented (sst-ans.404). With `principalDecides`, a verified incoming message from a
sender whose key changed can be held for the principal. The runtime saves the question,
but the principal cannot answer a held sender yet (sst-ans.405).
Ordinary approvals bind the recipient and key in the signed intent's `recipientKey`
field, outside the application's parameters. Dispatch checks that binding again.
`close()` ends the runtime like stopping the process, so a step still waiting for a trust-root
lookup releases and commits nothing, and the next lookup after reopening reads the evidence again.
A call to a provider that had begun stays `uncertain` after reopening, also when the provider was
never reached. Reconciliation settles it, and nothing is sent twice.
Trust roots cannot be combined with `signed-offer-acceptance` 0.2, `usage-control` 0.2 or signed
mandate status answers yet. Creating such an agent fails before anything is written.
A prose reply to a request that trust roots admitted works until the runtime closes. After reopening
it is refused with `protocol-violation`, because the saved request cannot be verified again yet.

The mandate store projection reuses the loaded credential and preserves ODRL
rule order and native supplements. The RDF vocabulary uses `awp:pay` for the
pilot payment action pending an ODRL profile decision.
