<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-80d) -->
<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-80d, review round 1) -->
<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-80d, review round 2) -->
<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-80d, review round 3) -->

# Brief 60-80d report: A2A and MCP send carriage (sst-ans.30; TR-1, TR-4, TR-8)

Branch `claude/project-thread-blfwcn-carriage`. Changes span `packages/agent-channels`
(security-critical) and `apps/agent-daemon`. There are no engine, matrix or agent-reference
changes, no new dependencies and no network beyond 127.0.0.1 in tests.

## sst-ans.30

### Gap as confirmed

- `packages/agent-channels/src/a2a/send.ts` and `src/mcp/send.ts` were reserved scaffolds
  with no send capability. Their profile constants (`a2a-data-part/0.2`, `mcp-structured/0.1`)
  did not match the reference bindings (`a2a-data-part/1.0`, `mcp-tool/2026-07-28`), which
  carry `application/vnd.answerable.signed+json` data copies.
- The daemon gate accepted only request carriage (`a2a-request`, `direct-http`). It could not
  receive a peer's response to a message it had sent, so no reply could reach
  `receiveCarriage`.
- TR-4 gap, confirmed by test: `a2a-result` frames sent to the daemon gate without
  correlation context were admitted even when the signed `inReplyTo` named another
  message, or when the reply moved to another conversation. The runtime enforces
  correlation only when the caller passes `directHttp.replyTo`, and nothing passed it.
  Three of the new tests in `test/carriage-replies.test.ts` fail when the `gate.ts` change
  is reverted; the fourth that fails is the MCP no-sent-message case.
- The cloud allowlist refused every MCP binding, so a remote MCP sender could not be
  composed in the cloud host.

### Change

1. **A2A send** (`@jeswr/agent-channels/a2a/send`, `createA2aSend`).
   - Renders the reference `a2aRequest` body byte for byte. Golden tests check it
     against agent-reference output. It also sends the A2A-Version and A2A-Extensions
     headers.
   - The wire is canonical JSON of `{ endpoint, request }`. The endpoint comes from
     operator `PinnedPeer` config, selected by the signed `to.actor`; content never
     supplies it. Endpoints are https only, with no userinfo, query or fragment;
     loopback http is allowed only through the test transport flag.
   - `transmit` re-verifies with the injected `verify` (the daemon passes
     `gate.verifyOwn`). It requires the request, signed payload and proposal to agree.
     It runs the executor fence (`io.assertAuthority()`) synchronously before dispatch.
   - Redirects are refused. The response is read under a byte bound: 64 KiB by
     default, configurable up to 1 MiB, enforced on `content-length` and on the stream.
   - Shared code is in the internal, unexported `src/carriage-http.ts`.
2. **MCP send** (`@jeswr/agent-channels/mcp/send`, `createMcpSend`).
   - Sends `server/discover`, then `tools/list`, then a `tools/call` of
     `answerable_exchange`, using the reference `mcpRequest` bodies and headers.
   - Discovery must name revision 2026-07-28, a tools capability and a server name and
     version. The tool list must be complete with exactly one tool, whose input and output
     schemas equal the reference schema; descriptions are dropped unread. Anything else
     refuses before the call.
   - All three requests carry the bearer token from `TokenProvider.send`. Each binding
     reaches a single pinned tool server (`peer`), so the channel token is never sent to
     another server (TR-7).
   - Each response is byte bounded. That replaces "bounded lines": the reference
     binding uses JSON responses, not SSE lines.
3. **TR-8.**
   - Each send half passes the bounded `CarriageResponse` and `SentMessage` to an injected
     `receiveReply` hook. Status, task state and `isError` are never a verdict.
   - The daemon's new `createCarriageReplies(gate)` (`src/cloud-receivers.ts`) sends a
     response to `gate.receiveCarriage` only if it declares a signed copy (legacy or
     document media type). It is sent as the new `a2a-result` or `mcp-result` carriage.
     It reports `{ admitted }` only from the gate's verdict, and only for the sent
     conversation.
   - Unsigned content, such as a peer gate's unsigned receipt, plain text or an MCP result
     without structured content, never reaches the gate and never counts as a reply.
   - The executor records `accepted` when a reply is admitted or the status is 2xx, and
     `uncertain` otherwise, including when the hook fails. That is a delivery record, not
     a verdict on the peer.
4. **TR-4.**
   - `gate.ts` (outside lane B and C regions) adds the result carriage types. It passes
     `replyTo` (the sent message ID) to the runtime as `directHttp: { replyTo }`.
   - The runtime then requires all of the following:
     - The reply is signed by the peer.
     - Its signed `inReplyTo` equals the sent ID.
     - The parent is in the outbox, in the same conversation.
     - The sender is the parent's recipient.
   - Otherwise it refuses with `wrong-audience`.
   - `replyTo` is also part of the gate's inbound scope digest, so the same frame with a
     different correlation is a distinct decision. Request carriage keys are unchanged.
5. **Retry.** The reference bindings make no idempotency guarantee, so neither send half
   sets `lookup`, `finalAbsence` or `idempotentResend`, and unresolved attempts stay
   uncertain. Rendering is deterministic, and a test confirms that resending sends
   identical bytes with the same JSON-RPC ID and message ID.
6. **Composition.**
   - No default network sender. Operators compose the send halves in the trusted preload,
     with `verify: gate.verifyOwn` and `receiveReply: createCarriageReplies(gate).a2a|mcp`.
   - The cloud allowlist adds `mcp-http` for remote MCP; `mcp` (local subprocess) stays
     refused.
   - `createCarriageReplies` is exported from the daemon root.
   - Documented in the daemon README (new "A2A and MCP send carriage" section and the cloud
     allowlist paragraph) and SKILL, and in the channels README (preview table, binding
     table, new section) and SKILL.

### Tests (fail first)

- `packages/agent-channels/test/carriage-send.test.ts` (16 tests, new). Before the change
  the send subpaths exported nothing, so every test failed. They cover:
  - golden parity with the reference A2A and MCP bodies;
  - identical bytes on resend;
  - the TR-8 outcome table: 200 or 204 is accepted; 500 with an admitted reply is accepted;
    500 without one, 404, a malformed hook result or a hook failure is uncertain;
  - oversized bodies, by content length and by stream, bounded with the hook never called;
  - redirects not followed;
  - an endpoint inside content ignored, and an edited wire endpoint refused;
  - tampered wire and forged signatures refused at transmit;
  - expired, early and invalid clocks;
  - unpinned and invalid messages, account mismatch, fence refusal identity, wrong grant
    scope, and a dropped connection treated as uncertain;
  - the copy bound and configuration validation;
  - the full MCP flow, with the bearer token on all three requests;
  - 16 incompatible discovery and tool-list answers, refused before the call.
- `packages/agent-channels/test/exports.test.ts`:
  - `./a2a/send` and `./mcp/send` are now non-empty surfaces;
  - each factory is exported only from its own subpath;
  - `./carriage-http` is not exported.
- `apps/agent-daemon/test/carriage-replies.test.ts` (12 tests, new, loopback HTTP).
  - Setup:
    - The peer opens a conversation with a signed describe.
    - The daemon gate releases one invoke.
    - The invoke is POSTed in the reference framing to a loopback peer server.
    - The peer's real reference runtime answers it.
    - The response goes through `createCarriageReplies` into the gate.
  - A2A cases:
    - admitted round trip;
    - HTTP 500 with a failed task state carrying a valid signed reply, admitted;
    - HTTP 200 carrying an unsigned refusal, or bodies that are not JSON-RPC: not a reply,
      and the gate is never called;
    - a reply correlating with no sent message: `wrong-audience`;
    - a signed reply whose `inReplyTo` names another message: `wrong-audience`;
    - a reply in another conversation: `wrong-audience`;
    - tampered bytes: `bad-signature`;
    - missing A2A extension headers: `malformed`.
  - MCP cases:
    - admitted round trip, using the reference `FictionalAuthorizationServer` token;
    - `requestedTokenResource` for its own server admitted, another server `not-authorised`;
    - no sent message: `wrong-audience`;
    - tampered bytes: `bad-signature`;
    - a result without structured content: not a reply.
  - Fail-first: with the `gate.ts` change reverted, four tests fail (the three
    A2A correlation cases and the MCP no-sent-message case). Without `createCarriageReplies`,
    none of the tests can run.
- `apps/agent-daemon/test/cloud.test.ts`: `mcp-http` is accepted, and `mcp` is still refused
  by the existing case. The new test fails when the allowlist entry is removed.
- `apps/agent-daemon/test/exports.test.ts`: `createCarriageReplies` is in the root export list.

### Remaining limits

Superseded items from round 1 are marked; see "Review round 1" below.

- **End-to-end test (resolved in round 1).** A narrow layer-lint exception now lets
  `apps/agent-daemon/test/carriage-send-e2e.test.ts`, and only that file, import the two
  bare send subpaths; it composes the real binding, projector, executor and gate.
- **Synthetic peers.** The daemon tests build pinned peers with the same `Cast` fixture
  that `src/testing.ts` uses, not with `createTestGate` itself. `createTestGate` uses the
  deny-all mandate, so it cannot release a message.
- **Response size.**
  - Responses over 64 KiB by default (1 MiB maximum) are cancelled and the attempt is
    uncertain.
  - A peer reply that is a document packet with large attachments therefore needs a
    larger `maxResponseBytes`.
  - The outgoing base64 copy is capped at 16 KiB (the reference string bound).
- **Delivery record (tightened in round 1).** Without an admitted reply, only a 2xx JSON-RPC
  result for the sent ID (for MCP, not `isError`) is recorded as accepted delivery. It does
  not mean the peer acted; only the gate's admission of a correlated signed reply shows that.
- **MCP preflight (fenced in round 1).** Discovery and the tool list are fetched on every
  attempt. Each request is now fenced like the call; they still present the bearer token,
  which the grant's `resource` binds to the pinned server.
- **MCP SSE responses.** The call sends the reference `Accept: application/json,
  text/event-stream` (the reference server requires both). A reply in an SSE body is not
  parsed: it is not a reply, and the send is uncertain unless a JSON result arrives.
- **No retry resolution.** There is no lookup or idempotent resend, because the reference
  makes no promise, so operators resolve uncertain attempts.
- **Changed profile IDs.** The `A2A_DATA_PART` and `MCP_STRUCTURED` constants changed IDs
  and media types to match the reference. No other workspace code used the old IDs;
  `packages/personal-agent` names its own pilot `a2a-data-part/0.2` binding, which is
  separate.
- **No agent cards.** Agent cards are not fetched; peers are pinned by operator config only.

### Recommended follow-ups

- Daemon composition of the send halves from operator configuration (one account per
  pinned MCP resource) is deferred to the trusted preload; file a tracker bead if the
  daemon should build them itself, which needs a lint decision.
- Parse a single bounded SSE `message` event in the MCP intake if real servers answer in SSE.
- If the reference A2A or MCP binding gains an idempotency key or a status lookup, add
  `lookup`/`idempotentResend` to the send halves.
- Optionally cache MCP discovery and the tool list per binding for their `ttlMs`.
- Optionally verify A2A agent cards (`checkAgentCard`) against the pinned key at
  configuration time.

## Review round 1

Reviews: `reviews/60-80d-gpt-review-1.md` and `reviews/60-80d-claude-review-1.md` (both FAIL).
Each fix has a test that fails on the pre-round source (verified by stashing the source and
rerunning: 9 channel tests, and 5 daemon tests including all 4 end-to-end tests, fail).

| Finding | Severity | Fix | Test (fails before) |
| --- | --- | --- | --- |
| Previews fail executor projection with preview-mismatch | high (GPT) | Preview is `withSignedMessage(...)`: the signed message, then the human-text heading and `Carried over <A2A or MCP> to the endpoint the operator pinned:\n<endpoint>`, the executor's supported layout | `carriage-send.test.ts` checks the executor rule for both bindings; `carriage-send-e2e.test.ts` projects through `createDaemonOutboxProjector` (the executor's `createOutboxProjector`) and transmits through `createExecutor` for both |
| MCP token not bound to the destination; intake fabricated the resource | high (GPT) / medium (Claude) | `SendGrant.resource` (channels and executor types, optional). MCP `authorize` refuses a grant whose resource is missing or differs from the pinned endpoint before any request (not-sent). `SentMessage.resource` carries the real grant resource; the MCP intake uses it and refuses without it | two-server test: grants for server A, another path or none send zero requests to either server; daemon intake without `resource` is not a reply and never calls the gate |
| Preflight requests unfenced | medium (both) | Every exchange runs `current()` + `io.assertAuthority()` in `beforeDispatch`; only `tools/call` calls `dispatched()` | happy path fences 3 times; preflight-refusal cases fence once per request; a halt after discovery stops `tools/list` (rejects with the fence's error); an expiry after discovery stops it unsent |
| 2xx recorded as delivered whatever the body | medium (Claude) | Accepted only when the gate admits a reply, or the 2xx body is JSON-RPC 2.0 with the sent ID, a `result` object and no `error` (MCP: not `isError: true`). Otherwise uncertain. JSON-RPC errors stay uncertain, not not-sent: the request was dispatched and the reference promises nothing about the peer's processing | TR-8 table: 200 refusal, 200 JSON-RPC error, wrong ID, wrong version, non-object result, non-JSON and 204 are uncertain; MCP `isError` and JSON-RPC error results are uncertain; e2e records an unsigned 500 JSON-RPC error as `uncertain` |
| Response bound applied after the transport buffered 1 MiB | medium (GPT) | `OriginFetchOptions.maxResponseBytes` sets the outer guard's `maxBytes` and is passed to the transport factory as `maxBytes`; the send halves pass their bound | a peer that streams 80 KiB and never ends is cancelled well before the guard deadline (fails by timeout before); origins test for the configured cap and its validation |
| `tools` array-like object accepted | low (GPT) | `Array.isArray(tools)` in the tool-list checks | `{ 0: tool, length: 1 }` refused before the call |
| Missing reply cases | low (GPT) | none needed | correlated signed `refuse` under HTTP 200 is admitted as the gate's verdict; a correlated reply signed by another pinned actor is refused `wrong-audience` |
| Daemon tests did not use the send halves | low (Claude) | narrow lint exception for `apps/agent-daemon/test/carriage-send-e2e.test.ts`, bare `a2a/send` and `mcp/send` specifiers only | `test/agent-layers.test.mjs` admits only that file's two bare imports; other send subpaths, relative paths, other daemon tests and daemon source stay refused |
| Daemon composes neither send half | low (Claude) | README states why: send subpaths are executor-only and the executor is composed in the trusted preload; the e2e test is the reference composition | docs only |
| MCP SSE reply dropped | low (Claude) | not changed: the reference server requires the SSE Accept value; documented as a limit | none |
| `gate.ts` overlaps lane B | low (Claude) | no further `gate.ts` edits in this round | none |

## Review round 2

Review: `reviews/60-80d-gpt-review-2.md` (FAIL, two mediums; everything else resolved).

| Finding | Severity | Fix | Test (fails before) |
| --- | --- | --- | --- |
| MCP resource check could go stale: later requests reread `accessToken` from a mutable grant | medium | `transmit` reads `access`, `accessToken` and `resource` once into a frozen snapshot before `assertGrant` and `authorize`; discovery, `tools/list` and `tools/call` and the reply intake's `resource` use only the snapshot | the provider rotates token and resource on the same grant object during discovery: all three requests still carry the original token and nothing reaches the other server; a getter-based grant is read once. The daemon intake fixture now issues the token for `https://tools.example/mcp`, not the loopback endpoint, and a result naming the endpoint is refused `not-authorised` (substituting `sent.endpoint` in the intake fails the test) |
| Malformed carrier results recorded as sent | medium | Without an admitted reply, delivery needs a structurally valid result: A2A exactly one message (`messageId`, a known role, a `parts` array) or one task (`id`, `status.state`, valid optional `status.message`); MCP `resultType: "complete"`, a `content` array of typed items and `isError` absent or exactly `false`. An admitted reply is still sufficient on its own | the empty-success fixtures now use valid results; new tables assert `{}`, partial, mistyped, doubled and string-`isError` results are uncertain and the valid shapes are accepted |

Fail-first: with the round-1 channel source restored in place, the three new channel tests
fail; with the intake's resource replaced by `sent.endpoint`, the daemon resource test fails.

## Review round 3

Review: `reviews/60-80d-gpt-review-3.md` (grant snapshot resolved; one medium, one low).

| Finding | Severity | Fix | Test (fails before) |
| --- | --- | --- | --- |
| Result validation too loose: A2A `parts: [null]`, an unknown task state, an MCP text block without `text` recorded sent | medium | A2A: every part is a non-null object with exactly one variant (`text` string, `file` with exactly one of a string `uri` or `bytes`, `data` object) and only `mediaType`, `filename`, `metadata` besides; task states must be in the A2A 1.0 `TaskState` enum (not unspecified). MCP: `text` needs string `text`; `image`/`audio` need string `data` and `mimeType`; `resource` needs a `resource` object with a string `uri`; `resource_link` needs string `uri` and `name`; any other or inherited type is uncertain | the A2A and MCP tables add the three GPT examples plus every missing or mistyped field, extra members, doubled variants and unknown types (uncertain), and each valid variant (accepted); both tables fail on the round-2 source |
| MCP table counted `ProviderRejectedError` as uncertain | low | the MCP table maps `ProviderRejectedError` to unsent, as the executor and the A2A table do | test-only |
