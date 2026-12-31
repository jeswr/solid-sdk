<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->

# @jeswr/app-mcp-server

> Experimental — AI-agent-generated. Credential-bearing composition; no deployment performed.

Private Node >=24 ESM app. `src/handler.ts` exports `createApp(options)` and the lazy,
environment-configured `handler(Request): Promise<Response>`. `src/index.ts` adapts it to
`node:http`, binding to loopback. `api/index.ts` exports the same Web handler for Vercel's
Node runtime. The prepared rewrite preserves all routes; automatic deployment remains disabled.

OAuth mode composes `@jeswr/mcp-oauth`, its AES-GCM vault, and
`@jeswr/solid-mcp/http`. Every authenticated MCP POST builds a new server and scoped
storage-client PodPort from the verified grant's pod session, including chat tools.
Opaque DCR client IDs map to stable `/clients/<id>` IRIs for memory provenance;
Client ID Metadata Document URLs retain their identity. Caller headers never reach the pod. Upstream OIDC and single-user client credentials use
`@jeswr/pod-auth/node`; storage descriptions outside the pod use guarded anonymous discovery.
LWS exact create-only operations fail closed because its names are hints.

Routes: `/mcp`, `/healthz`, `/client-id.jsonld`, `/auth/{authorize,login,callback,consent,
register,token,revoke,jwks}`, `/.well-known/oauth-authorization-server/auth`, and
`/.well-known/oauth-protected-resource/mcp`. The authorize form collects a WebID/issuer;
upstream Solid-OIDC login precedes explicit approval of the MCP client. Consent (`src/consent.ts`)
lists in plain words what the assistant will and won't be able to do, naming changes only when
writes are on, and always shows the host it returns to; the exact redirect URI and other request
values are under Technical details. An address that doesn't work on the sign-in form brings the form
back with one plain message, whatever the cause, so the page can't be used to probe other servers;
the attempt keeps its original deadline. Dynamically registered names carry an
"unverified (self-declared)" label; metadata-document clients are identified by their client_id
URL host, with their self-declared name shown separately. The shared `consentDisplay` helper
escapes and isolates each untrusted value with `<bdi>`, strips Unicode control/format characters from names,
and displays IDN hosts as punycode while keeping the exact redirect URI. Registration rejects
control/format characters in names. Vault-backed OAuth records check absolute expiry in reads
and consumption even when a backing store ignores TTL hints. Registration accepts at most ten
redirect URIs and expires after thirty days. Forms require the
browser's HttpOnly SameSite cookie, same-origin POST and CSRF secret. Callback state and
consent are consumed atomically. HTML escapes metadata, has no script and
one fixed style sheet that the CSP permits by hash, and carries CSP, frame denial, nosniff, no-referrer and no-store headers.
After login and approval POSTs, follow the native continuation link. This avoids
cross-origin form redirects being blocked by `form-action 'self'`.

To use a pod from Claude Desktop or Claude Code on your own computer you do not need this server:
see [the local setup](../../packages/solid-mcp/README.md#set-it-up-on-your-own-computer). Once this
server runs at a public HTTPS address, people connect with its `/mcp` address: in Claude under
Customize › Connectors, in Claude Code with
`claude mcp add --transport http solid-pod https://YOUR-SERVER/mcp` and then `/mcp` to sign in.

Run locally from the repository root (Node 24):

```sh
export PATH=/opt/node24/bin:$PATH # where installed
pnpm install --frozen-lockfile --ignore-scripts
pnpm --filter @jeswr/app-mcp-server... run build
export MCP_PUBLIC_ORIGIN=https://localhost:3443
export MCP_VAULT_STORE=file
export MCP_VAULT_DIRECTORY=/tmp/solid-mcp-private-vault
# Set MCP_VAULT_KEY from your secret store: canonical base64 of 32 random bytes.
PORT=3200 pnpm --filter @jeswr/app-mcp-server start
```

OAuth mode requires HTTPS even on loopback. Put a trusted local TLS proxy on `:3443`
forwarding to the Node listener on `:3200`, or use the disposable TLS integration harness
below. Use the public HTTPS origin behind a proxy that preserves Host. URL generation uses only
`MCP_PUBLIC_ORIGIN`, never forwarded headers. `MCP_ALLOWED_ORIGINS` is a comma-separated
list of exact browser origins; the default permits no cross-origin browser MCP calls.
The broker can exchange its ID token for LWS access only with an authorization server on the
issuer's origin or a storage root's origin. `MCP_LWS_AUTHORIZATION_SERVERS` is a
comma-separated list of further HTTPS LWS authorization servers to trust; a server that a
resource names in its metadata is never trusted on that basis alone.
Writes default off; set `MCP_READ_ONLY=false` explicitly to enable them. Personal tools
retain the pod's purpose policy and special-category audit requirements. A profile must
advertise exactly one storage root; ambiguous profiles fail closed.

Chats, assistant memory and the sensitive-read audit log work on WAC and on
ACP pods where the server can verify owner-only access. On ACP the server
checks the inherited rules and each file's own rules. It never writes an ACR.
If a tool can't confirm private access, remove other grants on the destination
and its parents or choose a private pod. Make sure the server can read the
access rules. On Community Solid Server, also check the server's rules above
the pod. See the [security notes](../../packages/solid-mcp/SECURITY.md) for
limits on those checks and what to do if access changes during a write.

The default `MCP_VAULT_STORE=kv` uses the mcp-oauth Upstash/Vercel KV environment variables.
OAuth grants, replay/revocation tombstones, browser transactions, the signing key and pod
refresh credentials all share the encrypted atomic store, allowing multiple workers and
restarts. Keep `MCP_VAULT_KEY` stable. Explicit `memory` is for one process; `file` needs a
private local filesystem. Vercel rejects either local store. Operators must supply rate
limits and cleanup for legacy permanent records; retain replay/revocation tombstones through grant expiry, and
never reuse retired session IDs. Browser flows, pending login and their consumption markers have a ten-minute storage TTL;
transitions preserve their original deadline. Unused authorization codes expire after five
minutes; consumed code evidence is retained through grant expiry for replay revocation. TTLs are
implemented by memory, file and shared KV vaults. Upstream sessions have the broker's absolute
thirty-day lifetime. Refresh failures release ownership only for provably unsent requests,
retryable OAuth errors (5xx or nonce challenges), or HTTP 429. Uncertain sent outcomes,
other OAuth 4xx, malformed refreshed claims and rotation persistence failures retire the session
and require login. Claims older than the 60-second refresh deadline are retired, never taken
over. Release/deletion retries are bounded to eight attempts with exponential backoff; persistent
store failures throw. This favors avoiding reuse of potentially spent tokens over availability.

The app adapts two CSS PUT differences: a verified existing-container 409 becomes a
create-only 412, and missing binary write ETags are recovered through exact byte readback
with a strong validator. Memory mutexes carry unique opaque ownership bytes, so a replaced
lock cannot be adopted during that readback. ACL failures, changed bytes and weak validators
still fail closed. Package code and its permission checks remain unchanged.

For a local CSS only, `MCP_ALLOW_LOOPBACK=true` enables the existing DNS-pinned loopback
development transport. Production leaves it unset. A remote provider must be able to
dereference the HTTPS Client ID Document.

Single-user service-account mode uses `MCP_MODE=single-user`, `SOLID_MCP_ISSUER`,
`SOLID_MCP_CLIENT_ID`, `SOLID_MCP_CLIENT_SECRET`, `SOLID_MCP_POD_ROOT` (ending `/`),
and `SOLID_MCP_WEBID`. Supply a separate random base64url `MCP_ACCESS_TOKEN` of at least
32 bytes. Configure your MCP client to send that bearer to `/mcp`; this mode does not
offer public registration or interactive OAuth. The server exchanges CSS credentials
for DPoP tokens and keeps its key/token cache only in memory. Pod tokens cannot authenticate
to MCP, and the MCP bearer is never forwarded. Supply secrets through the environment;
neither the server nor the tests print them.

Validation: `pnpm --filter @jeswr/app-mcp-server test` runs unit and local CSS integration
tests. The integration suites require `openssl` and free loopback ports 3390 (CSS), 3391
(MCP), and 3392 (the connector client metadata HTTPS document). Files run sequentially
because they share those ports. Each suite boots pinned CSS 8.0.0-alpha.3 once on a private
Unix socket behind a loopback TCP listener, generates a temporary TLS certificate, trusts it
only in the test worker and CSS child, and seeds unique accounts/private data. Profile storage
and issuer seeding uses the existing typed Agent accessors and the N3 Writer; CSS's other
profile fields are retained. Setup/login failures fail the suite, and servers/certificates
are removed at exit. No external service or real account is used.

`test/css.e2e.test.ts` uses the MCP TS SDK for discovery, DCR, PKCE and token exchange;
scripted native forms and CSS account controls complete consent. Every exposed tool and
alias is called, with health policy denial expected. Separate owner-isolation/revocation
and single-user scenarios run on the same CSS.

`test/everyday.e2e.test.ts` passes data both ways between the everyday tools and the suite apps'
own libraries, imported from `apps/suite/src` (the `@/` alias in `vitest.config.ts`). The packages
those files need are devDependencies here so that Turbo builds them first.
`test/everyday-requests.e2e.test.ts` carries out a day of ordinary requests in one family's pod
(`test/household.ts`) and checks each in the apps' libraries. `test/everyday-apps.test.ts` needs no
server: it compares the tools' rules for repeating events and tasks with the apps' on random input.
`test/everyday-acp.e2e.test.ts` exercises the everyday tools on ACP.
`test/personal-acp.e2e.test.ts` saves and replays chats, adds and removes
memory, reads the audit log through the Settings reader and checks hosted
consent records on WAC and ACP. It checks access anonymously and as a second
account. It also tests refusal when a folder is shared, when a new message
already has unsafe access rules or when the server grants public access
above the pod. In one case the owner shares a
message just as it is saved. CSS omits the PUT ETag, so the assistant warns
of possible exposure and leaves the file for the owner to check.

`test/connectors.e2e.test.ts` exercises remote connector protocol profiles, using the
SDK's Streamable HTTP client for initialization, tool listing and calls:

- Claude custom connectors (claude.ai / Claude Desktop): discovery follows the 401
  resource-metadata challenge and its AS identifier, then separate Client ID Metadata
  Document and RFC 7591 DCR runs use the exact
  `https://claude.ai/api/mcp/auth_callback` redirect. Both registration modes are currently
  advertised and required to pass. The metadata document is served over local TLS.
- ChatGPT developer-mode connectors/apps: DCR uses
  `https://chatgpt.com/connector_platform_oauth_redirect`. Tests parse and check the exact
  search/fetch envelopes, fetch every returned ID, find a saved chat title and a generic
  Markdown memory note, and check every tool's read-only annotation. Protected PKG memory
  remains excluded from generic search; personal reads use purpose-limited tools.
- Both use PKCE S256 and the MCP resource on authorization and token exchange, and
  intercept the external callback without fetching it. Negative cases cover PKCE plain,
  exact redirect/resource binding, a second resource sharing the issuer/key/grant store,
  upstream pod-token passthrough, foreign Origin, and refresh rotation/reuse revocation.
  ChatGPT registration additionally refuses non-loopback HTTP redirects and unsupported
  confidential-client authentication. The Claude session covers shared-context absence,
  card redaction, two-message chat save/list/get/export, preference/address memory, policy
  denial of health reads, current generic listing boundaries, and write refusal in default
  read-only mode.

The connector harness refuses non-local fetches. It checks that `context_read`
can read the shared context and generic tools cannot read or list it. The tests
exercise the connector protocols locally without opening vendor UIs.
The existing `agent-daemon-container` CSS CI workflow also runs the MCP e2e files.

Run the suites with `pnpm --filter @jeswr/app-mcp-server test:e2e`, or only connector
acceptance with `pnpm --filter @jeswr/app-mcp-server test:e2e:connectors`.
`pnpm run gate` runs the affected workspace gate. No publish or deploy is needed.

OAuth consent now persists an owner-only connection record in private/pkg/clients/ before issuing
an authorization code. A failed or timed-out system write/readback returns server_error and
retires the bound grant/session. These system writes and daily last-used metadata are allowed
on read-only tool servers. The record inherits its protected WAC folder's
defaults. On ACP the server checks the destination before creation and verifies
the saved record's access before issuing the code. It also checks access for
daily and revocation updates. If consent returns `server_error`, check that
`private/pkg/clients/` and its contents are private, that the server can
read the access rules and that the pod is responding promptly.

Every authenticated /mcp request freshly reads the record through the scoped broker session,
refusing redirects with a three-second deadline and a 64 KiB cap. Missing, malformed, revoked or
resource/client-mismatched records retire the verified grant and return generic 401, including
when revocation cleanup fails. Pod/network/timeout/401/403/redirect/5xx failures return 503 with
Retry-After: 5 without retiring the grant. Restoring a record cannot revive a retired session.
A server that allows changes also needs an approval of its present list of changes (or a later
one). Without it the connection's record is marked disconnected where possible, the grant is retired
and the answer is 401; if the vault can't say, the answer is 503 and nothing ends.
No migration exists for older grants without records. Last-used updates use a strong If-Match
validator, a separate two-second deadline and a UTC day; conflicts/failures are best effort.
The consent completion hook runs only after the browser's explicit approval, never at callback.
Until F1-B consent choices land, records describe OwnerPolicy with ServiceProvision and
Personalisation; authority remains with the grant and current pod purpose policy.
You can disconnect it any time in your suite under Settings › Assistants.
Single-user mode writes no records; revoke it by rotating MCP_ACCESS_TOKEN.
