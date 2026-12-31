---
name: mcp-server
description: Use when implementing the Node composition app for the W9 MCP server.
---
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->

# MCP server composition

Read the W9 `specs/mcp/DESIGN.md` and MCP-11 task in the planning repository before
composing transports, OAuth or consent. This is a private Node >=24 ESM app, with a
plain node:http entry and an exported Web Request → Promise<Response> handler.
The app composes the existing MCP HTTP transport, OAuth core, encrypted atomic vault,
and broker sessions. Browser completion requires the flow cookie, callback state,
same-origin form POST and single-use CSRF-protected consent. Never expose the core's
trusted authorize seam as an unauthenticated route. Consent must show the exact request redirect
and emphasize its host, mark DCR names "unverified (self-declared)", and identify metadata-document
clients by the client_id URL host. Use mcp-oauth's consentDisplay(context) for escaped, bidi-isolated untrusted values
and punycode hosts. Registration rejects Unicode control/format characters in client names.
Check record-envelope expiry in get/consume even if the vault ignores TTLs. Keep original ten-minute TTLs on
browser/pending state and consumption markers; DCR expires at thirty days with max ten redirects.
Unused codes expire at five minutes; used code evidence stays through grant expiry. Permanent
session revocation tombstones never receive ephemeral TTLs. OAuth records and the signing key
share the vault; Vercel requires shared KV. Single-user mode requires a separate MCP
bearer and keeps CSS DPoP credentials server-side. Preserve read-only defaults.
Fragment WebID login resolves the profile issuer and binds the callback to that exact
verified WebID. A login address that fails returns the form with one fixed message and the same
flow, CSRF secret and deadline; never say why it failed. Every line in src/consent.ts must be true
of what solid-mcp enforces in that mode. The flow keeps which list of changes the page showed;
approve only that list, and only on a server whose present list is the same. Native continuation links preserve form-action 'self' without scripts.
Keep the app's CSS adapter fail-closed: verify actual LDP types before translating
create-only container conflicts, and byte-verify strong binary validators with unique
memory-mutex ownership markers. Never adopt a replaced lock or a weak validator.

Internal dependencies must use workspace:*. Use fixtures and injected services in tests.
Run lint, build, typecheck and test through pnpm. Do not deploy or publish from this task.

For MCP-A1 S2b, createConnectionGate owns consent record persistence and fresh request checks.
Use the generated browser-safe mcp-connections facade and pkg-memory's owner-only helpers.
Never hand-build records or accept request-selected record URLs or grant IDs. Hook only trusted
consent completion. Bound record writes, verification and checks to 3 seconds. Use a writable
system PodPort even for read-only tools. Protect the WAC folder or prove the ACP audience
before and after creating each folder and record. Recheck ACP on last-use and revocation writes.
Keep the anonymous transport for checks above the pod separate from the owner's session.
Never write an ACR. Refuse any backend that cannot establish private access.
Retire only IDs from verified principals, return the same generic 401 on cleanup failure,
and preserve grants on unavailable
reads (503 / Retry-After: 5). Reuse the authenticated podRoot in the server factory. Last-used
writes have strong If-Match, 2 seconds, UTC-day granularity and ignored failures/conflicts.

Connector acceptance lives in `test/connectors.e2e.test.ts`. `test:e2e` runs the CSS
files sequentially. `test:e2e:connectors` selects connector acceptance alone. Use
`test/personal-acp.e2e.test.ts` for real WAC and ACP chat, memory, audit and
connection checks, including refusal on a shared pod. Reuse
`test/css.ts` for native browser forms, CSS controls, account seeding and TLS lifecycle.
Discover endpoints from the protected-resource challenge/AS metadata, retain Claude's
and ChatGPT's exact HTTPS callback URIs, and intercept callbacks before network access.
Both CIMD and DCR are advertised and must pass. Keep metadata serving on local TLS,
CSS behind the loopback-only Unix-socket proxy, and non-local client fetches refused.
Search tests use generic notes outside private/pkg. Keep protected memory
out of generic search. Verify that context_read can read the shared context
and that generic tools cannot list or read it. Use a shared issuer, key and
store for wrong-audience tests.
