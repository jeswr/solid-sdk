---
name: agent-executor
description: Use when working on the single action enforcement point surface in @jeswr/agent-executor.
---
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->

# @jeswr/agent-executor

Read agent DESIGN §2 / §4.1 and README.md before changing behavior. The root exports
createExecutor, proposalTermsDigest, durable filesystem adapters and the three-attempt
bound. Contracts are in src/types.ts; explicit synthetic fakes live only in ./testing.

Proposers must derive the approval preview from the gate summary and the wire before
sealing action terms. Use `createOutboxProjector`, which does exactly this and whose
entries the executor accepts (a bare `binding.send.preview(wire)` or a gate summary
alone is refused as preview-mismatch):
```ts
const wire = await binding.send.render(renderable, binding.carriage, expected);
proposal.renderedPreview = await approvalPreview(summarize(renderable), binding, wire, renderable);
const entry = { proposal, renderable, account, wire, wireDigest: wire.digest };
proposal.intent.termsDigest = proposalTermsDigest(entry);
```
The projector refuses a binding without a `send.preview` function as
unsupported-binding before the gate signs. The executor compares that preview byte for byte after wire validation and before
mandate/approval work on every attempt, retry, resend and pre-dispatch re-evaluation.
`checkEntry(entry, release)` runs the same content checks before an entry is published. Store
the entry in the outbox only after it passes.
Mismatch or parser exception means refused(preview-mismatch), with the same
tamper-suspected and decision audit handling as wire-mismatch. Never substitute a
free-text summary, HTML alternative or renderable-derived preview. Email includes
To, Subject and decoded text/plain with footer (CRLF to LF only). Matrix uses body;
Teams uses its card text block; Mastodon uses status; Discord includes content and
embed footer. A channel whose wire names a destination puts it first (`Where it is sent:`, one
`<label>: <identifier>` line each, blank line); after it, envelope carriages (email,
Teams, native Matrix) start with the complete signed message, then the human text; Direct previews as the signed message itself.
Preserve uncertain obligations when refusing a resend. Preview parsers must be pure,
bounded, hostile-input hardened and throw ChannelParseError on refusal.

Preserve the nine-step order and fail closed. Halt precedes proposal/mandate reads;
proposal state never grants authority. Re-evaluate every queued item on control/mandate
change, and recheck authority after asynchronous lookup/token waits. Supply the
required synchronous io.assertAuthority fence to bindings: it checks the shared
revision and latest authority deadlines through the request-local beforeDispatch hook,
after all binding and transport awaits (including inner DNS and body buffering),
immediately before underlying fetch/delivery with no intervening await. The fence
also runs the required synchronous ControlStore.assertNotHalted check (only ENOENT
means clear), so local HALT changes during transport waits need no polling notification.
Pre-delivery gate refusals settle as not-sent; preserve prior resend uncertainty and acknowledgements for
requests already issued. The host must call
onApprovalChange for every detected approval-store change to invalidate in-flight snapshots
and re-evaluate queued items. Only verified owner
approvals and controls enter their adapter seams. Verify controls with `lapsedLimits` and supply
`accountRecord`, so the owner's disconnected accounts and switched-off actions are enforced. Exact wire and all action terms are
approval-bound; a normal approval cannot override a prohibition or hard limit. A signed
payload with model-written free text (`authorship` or `content`), or one that cannot be
decoded, always needs a verified owner approval, even under an autonomous permission.

Accounting and claims share a store-wide lock; attempting/uncertain committed amounts
count as spent over the union of outbox and ledger. Require a signed currency for spend
limits; do not guess it to work around the stacked mandate API's missing fields.

Persist attempting with fsync before the provider call. A crash is uncertainty, never
absence. Only positive exact-wire lookup reconciles delivery. Reattempt unresolved
requests only with causal finalAbsence, or identical A2A receiver-deduplicated resend,
max three attempts. A timeout does not cancel the original request. Preserve positive
sent evidence against late failures. The host must hold a single-writer process lease.
Recognize the channel's actual ProviderRejectedError and SendNotDispatchedError classes
(send-only provider/send export), never their names or messages. The latter proves a
local refusal before an effectful send dispatch and preserves the original cause;
read-only preflight does not create send uncertainty. Provider response parse failures
after send dispatch remain uncertain. Settle it as rejected without storing provider text;
unresolved resends retain their earlier commitment. Bound and validate real binding
reference shapes on both acknowledgement and positive lookup paths.

Filesystem operations are injected to preserve the agent layer import boundary. Do not
add raw provider/network/model access or expose a read token through the send projection.
Audit entries contain digests and references, never message bodies, tokens or provider
error text. Surface durability/audit failures; never treat missing audit reads as zero use.

Follow ADR-001 D4: Node >=24, ESM exports, workspace dependencies, strict TypeScript,
Biome, and Vitest. Maintain 100% per-file branches/functions/lines/statements coverage,
including actual durable crash/restart and adversarial asynchronous cases.

Never use live providers or credentials in tests. Send implementations belong exclusively
in channel send subpaths, importable only by agent-executor and channel tests. Only
agent-model-gateway may import OpenAI or Anthropic SDKs; it must never import agent-audit.
