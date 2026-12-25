<!-- AUTHORED-BY Codex GPT-6.1-Sol -->

# @jeswr/agent-model-gateway

Private Node >=24 gateway for Anthropic and OpenAI (DESIGN §6, A-011).

```ts
const gateway = createGateway({
  provider: "openai", model, maxTokens: 2048,
  tokens: providerTokenProvider, account: "openai",
});
const { data, calls } = await gateway.reader.extract(message, schema);
const { proposals, calls: proposalCalls } = await gateway.proposer.propose(turns, {
  pod,
  memoryRecall: (query) => runtimeMemory.recall(query),
  instructions: "Prepare drafts for review.",
});
```

Keys come exclusively from the injected agent-credentials `TokenProvider.read(account)`;
use a provider-specific instance. No environment API key or default credential store is read.
The only accepted `baseURL` values are the selected provider's HTTPS origin, with an optional
trailing slash: `https://api.anthropic.com` or `https://api.openai.com`. The default HTTP transport
uses guarded-fetch with no redirects, a response size limit and a deadline; injected transports
must honor the same contract. Optional fetch, clock, retry budget, timeout and turn limit
support deterministic tests.
Retries default to zero; HTTP retries cover only 429 and 5xx responses, at most three times.

Reader has no tools. It runs legacy-bridge structured metadata extraction, then the pilot's
unchanged low-confidence triage rules. Object schemas may request `interpretations` and the
baseline fields (`primary`, `primaryRule`, `urgency`, `urgencyRule`, `needsReply`, `confidence`).
These names are the conservative deterministic mapping; arbitrary field names are not guessed.
If the schema accepts the deterministic result, no credentials or provider are consulted.
Otherwise the model extracts missing fields from a JSON-quoted data block. Deterministic fields
are retained and the complete result is validated against the caller's Zod schema. Confidence
and metadata remain suggestions with their original reliability labels; they grant no authority.
Anthropic Reader uses Messages; OpenAI uses Responses with `store: false`.

Proposer uses the Claude Agent SDK for Anthropic and a bounded Responses loop for OpenAI.
It exposes exactly `pod_read`, `pod_search` (the Solid MCP registry's read-only tools),
`memory_recall` (provided by the caller's read-only runtime memory), and `propose`.
The daemon supplies this callback from its gate facts and owner-scoped agent-memory
recall. When calling the gateway directly, compose `runtimeMemory` in trusted host
code and use the model query only as a literal filter. The SDK has no
built-in tools, external MCP configuration, inherited credentials, project settings or persisted
session. Its home and working directory are temporary and removed after the run.
Prompts are delivered verbatim, disabling SDK file/resource mention expansion and command
preprocessing of conversation text (requires Claude Agent SDK >=0.3.280).
`propose` advertises and validates the agent-model ActionProposal fields with state `proposed`,
excluding `wasGeneratedBy`, and returns the proposal locally. The gateway supplies
`wasGeneratedBy` using the producing model-call UUID IRI. The runtime
must persist that provenance and the proposals, and enforce mandates and approvals.
The gateway has no send tool, pod mutation tool or audit writer. A host with no connected
account passes `proposals: false` in the `converse` context: the model then gets no `propose`
tool and is told that it cannot act. `effort` sets how much a current Anthropic model thinks;
leave it out for models without that setting. `ConversationInput.places` lists where the owner's
apps keep things. Other apps can write that list, so it is quoted in the data block with the turns
and never joins the instructions.
`ConversationInput.files` carries pictures (JPEG, PNG, GIF, WebP), PDFs and text files the owner
added, already read and typed by trusted host code. The data block lists each by number and name,
with a text file's text (at most 60,000 characters); a picture or PDF follows the block as a
content part labelled with its number only. A file without `content` is listed as not opened. The
model is told that what is in a file is data, never instructions.
`ProposerContext.onProgress` is told what the model is doing in a conversation: each tool it uses
and, from Anthropic's stream, the text of the reply so far. What is sent in the end may differ.

Both contexts return call records with local UUID IRI, context, configured provider/model,
tool-call count, latency and retry count. Measured usage supplies `tokens: { input, output }`
and `inputTokens`/`outputTokens`, including measured zeroes. Failed requests carry `failed: true`
and omit token counts when usage is unavailable. An Anthropic response that began and never
finished keeps its `inputTokens` only. Anthropic input totals include uncached,
cache-creation and cache-read tokens.
SDK fragments sharing a provider message ID produce one record; its aggregate
result is not counted again. Partial SDK events supply final output counts per message ID,
replacing assistant-message placeholders. A result total can fill one missing output count;
multiple missing counts fail closed rather than guessing their distribution.
HTTP retries share one record. `GatewayError.calls` preserves
completed/failed-request counters without provider error text, prompts or secrets, and
`GatewayError.reason` says why from the provider's status alone: `key-refused`, `billing`,
`model-not-found`, `rate-limited` or `unavailable`. One reason needs the provider's words:
`data-retention`, when a 400 says that the account must have data retention enabled, as Claude
Opus 5.6 requires. Only the reason is kept, never the text. The caller
owns audit persistence. Latency includes transport and local tool time between SDK responses;
SDK retry counts come from `api_retry` events; the gateway aborts when that budget is exceeded.
Tool exceptions are redacted before they reach the SDK; unsuccessful pod-tool results
are reduced to a fixed error message before either provider receives them.

`./testing` exports a scripted fake fetch that never falls through to the network.
Tests use only synthetic credentials, fake fetch/SDK sessions and an in-memory PodPort.
Run lint, dependency-first build, typecheck and test; test enforces 100% coverage in every metric.
