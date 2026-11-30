<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-80d) -->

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

- **No end-to-end test of real binding to real gate in one test.**
  - Layer lint forbids daemon source and tests from importing `@jeswr/agent-channels/*/send`
    (fixture `scripts/__fixtures__/agent-layers/daemon-send`), and channels cannot import
    agent-reference or the daemon.
  - The channels tests therefore prove the send halves against reference-generated golden
    bodies with a stub `receiveReply`. The daemon tests prove the reply intake and gate
    against real reference frames sent by a test-local sender.
  - The two halves meet only at the typed `CarriageResponse`/`SentMessage` contract.
- **Synthetic peers.** The daemon tests build pinned peers with the same `Cast` fixture
  that `src/testing.ts` uses, not with `createTestGate` itself. `createTestGate` uses the
  deny-all mandate, so it cannot release a message.
- **Response size.**
  - Responses over 64 KiB by default (1 MiB maximum) are cancelled and the attempt is
    uncertain.
  - A peer reply that is a document packet with large attachments therefore needs a
    larger `maxResponseBytes`.
  - The outgoing base64 copy is capped at 16 KiB (the reference string bound).
- **Delivery record.** A 2xx response without an admitted reply is recorded as accepted
  delivery: the peer's HTTP layer took the bytes. It does not mean the peer acted. Only
  the gate's admission of a correlated signed reply shows that.
- **MCP preflight.** Discovery and the tool list are fetched on every attempt, after
  `TokenProvider.send` and before the dispatch fence. They are read-only requests, but they
  present the bearer token, which is bound to the pinned server.
- **No retry resolution.** There is no lookup or idempotent resend, because the reference
  makes no promise, so operators resolve uncertain attempts.
- **Changed profile IDs.** The `A2A_DATA_PART` and `MCP_STRUCTURED` constants changed IDs
  and media types to match the reference. No other workspace code used the old IDs;
  `packages/personal-agent` names its own pilot `a2a-data-part/0.2` binding, which is
  separate.
- **No agent cards.** Agent cards are not fetched; peers are pinned by operator config only.

### Recommended follow-ups

- Give operators a channels-side test composition, or a narrowly scoped layer-lint
  exception for one daemon integration test. Either would let one test drive
  `createA2aSend`/`createMcpSend` into `createCarriageReplies` end to end.
- If the reference A2A or MCP binding gains an idempotency key or a status lookup, add
  `lookup`/`idempotentResend` to the send halves.
- Optionally cache MCP discovery and the tool list per binding for their `ttlMs`.
- Optionally verify A2A agent cards (`checkAgentCard`) against the pinned key at
  configuration time.
