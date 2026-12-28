<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Claude Opus 5.5 -->
<!-- AUTHORED-BY Claude Fable 5.2 -->

# Reactive authentication

> **Experimental — AI-agent-generated workspace integration.** Imported with history from
> `jeswr/reactive-authentication-ai` main at `1b0a7ec`, as `@jeswr/reactive-authentication`.
> This security-critical protocol engine retains its upstream API. Suite policy belongs in `@jeswr/pod-auth`.

> **Independent implementation, not released.** This repository,
> [jeswr/reactive-authentication-ai](https://github.com/jeswr/reactive-authentication-ai), is a separate
> implementation built on [solid-contrib/reactive-authentication](https://github.com/solid-contrib/reactive-authentication)
> at `82b677f`. It has not been merged upstream or published to npm: `@solid/reactive-authentication` on npm
> (0.1.x) does **not** contain the API described here. Build and install it from source (see [Install](#install)).

Authenticate `fetch` reactively: send requests as they are, and when a server inside an explicitly trusted
boundary answers `401`, let a composable provider upgrade the request with credentials and retry it.

Supports [Solid-OIDC](https://solidproject.org/TR/oidc) (DPoP-bound tokens, refresh rotation, WebID
identity, UMA authorization servers), OAuth client credentials, and the active [W3C Linked Web Storage](https://github.com/w3c/lws-protocol)
authentication suites — OpenID Connect, SAML 2.0 and self-signed controlled identifiers — through RFC 8693
token exchange, plus the discontinued `did:key` draft retained for compatibility (the controlled-identifier
suite supersedes it). Ordinary OAuth 2.0 / OpenID Connect APIs — Google, Microsoft Graph, Auth0, Keycloak —
work through [standard OAuth sources](#standard-oauth-google-microsoft-and-other-providers). Any other
protocol plugs in through the `TokenProvider` interface. See the
[protocol support matrix](docs/protocols.md) for sources, test evidence and draft limitations.

## Install

Requires Node.js 24.5 or later to build and test (Web Locks). From the `solid-sdk` workspace root:

```batch
pnpm install --ignore-scripts
pnpm --filter @jeswr/reactive-authentication run build
```

Workspace consumers declare the package with a workspace dependency:

```json
"@jeswr/reactive-authentication": "workspace:*"
```

The imported package is private pending suite conformance. Its four exports are `.`, `./elements`,
`./registerElements`, and `./service-worker`; it is not published to npm.

## Quick start (Solid-OIDC in a page)

```js
import "@jeswr/reactive-authentication/registerElements"
import {
    CachingAuthorizationServerProvider, CachingClientProvider, CredentialBoundary, DPoPTokenProvider,
    DynamicRegistrationClientProvider, ReactiveFetchManager, XASProvider,
} from "@jeswr/reactive-authentication"

const provider = new DPoPTokenProvider(
    "https://app.example/callback.html",                    // posts its URL to the opener (see callback.html)
    document.querySelector("authorization-code-flow"),      // popup UI
    new CachingAuthorizationServerProvider(new XASProvider(document.querySelector("idp-picker"))),
    new CachingClientProvider(new DynamicRegistrationClientProvider()),
)

const manager = new ReactiveFetchManager({
    providers: [provider],
    boundary: new CredentialBoundary(["https://alice.solidcommunity.net/"]), // who may receive credentials
})

const response = await manager.fetch("https://alice.solidcommunity.net/private/notes.ttl")
```

```html
<authorization-code-flow></authorization-code-flow>
<idp-picker><option value="https://solidcommunity.net"></option></idp-picker>
```

`manager.registerGlobally()` replaces `globalThis.fetch` (reversible with `unregisterGlobally()`); providers
keep using the replaced function for their own requests, so login cannot deadlock on itself.

A complete page with persistence, issuer hints, identity and logout is in [`examples/solid-oidc.html`](examples/solid-oidc.html).
More examples: [LWS suites, service worker, client credentials, custom protocols](examples/README.md).

## Concepts

- **Credential boundary.** `new CredentialBoundary([...])` lists containers (trailing `/`, matched by origin and
  path segment) and exact resources that may receive credentials. Anything else — third-party URLs found in
  data, look-alike hosts, `/alice-evil/`, encoded traversal such as `/alice/%2e%2e%2f` — is fetched without
  credentials and never upgraded. Widen it at runtime with `boundary.add()`; storage discovery never widens a
  static boundary. Alternatively opt into an [automatic boundary](#automatic-credential-boundary) that
  admits verified storage roots.
- **Providers** decide whether they can answer a challenge (`matches(request, challenge)`) and attach
  credentials (`upgrade`). Optional `invalidate` renews rejected credentials; `forget` logs out.
- **Reactive algorithm.** Bodies are buffered (bounded, abortable) for replay; a body over `maxReplayBodyBytes`
  (default 16 MiB) rejects with `ReplayBodyTooLargeError` and a stream is cancelled once past it. One retry for
  DPoP nonces and one renewal after a rejected token; credentialed redirects are followed hop by hop with
  credentials re-evaluated per URL; an authenticated write answered by a browser-hidden redirect is returned,
  not repeated.
- **Non-interactive requests.** `client.fetch(input, init, { interactive: false })` passes
  `{ interactive: false }` as `upgrade`'s third argument (interactive upgrades keep the two-argument call).
  `DPoPTokenProvider`, `SolidUmaTokenProvider` and `OidcIdTokenSource` (via `CredentialRequest.interactive`)
  then use only cached sessions and refresh grants (`OidcSession.get(..., "never")`, which skips even the
  `silentAfterRefreshFailure` `prompt=none` grant) and throw `InteractionRequiredError` otherwise; the client
  answers with the challenged 401. Providers that ignore the option may still interact.
- **Composable Solid-OIDC.** `IssuerProvider` (picker, `WebIdIssuerProvider`, `HintIssuerProvider`,
  `PatternIssuerProvider`) → `XASProvider` (discovery) → `ClientProvider` (dynamic registration or a Client
  Identifier Document) → `CodeProvider` (popup element, service-worker bridge, or your own) →
  `DPoPTokenProvider`. Caching wrappers accept [Key Value Kit](https://github.com/jeswr/KeyValueKit) stores.
- **Storage context.** Sessions and caches are grouped per verified Solid/LWS storage, falling back to the
  exact URL; see [protocols](docs/protocols.md#discovery-and-trust).
- **Identity.** `provider.identity(request)` reports validated ID token claims (issuer, subject, `webid`,
  `azp`), optionally checked against the WebID profile (`verifyWebId: true`). Tokens are never exposed.

`DPoPTokenProvider.session` exposes its `OidcSession` for composition. Pass that session and the same
`fence` to `SolidUmaTokenProvider`'s `session` option to reuse the Solid credential context, or to
`OidcIdTokenSource`'s `session` and `context` options for LWS exchange. A different fence is rejected.
Without these options, the providers retain their independent-session behavior.
`oidcSessionKey(callbackUri, options, issuer, context)` returns the key an `OidcSession` built with that
callback and those `namespace`/`account`/`scopes` options uses for one stored session (cache, session store
and lock), so a composing layer can address it without re-deriving the formula.

## Automatic credential boundary

Applications that cannot list storages in advance can opt into `AutomaticCredentialBoundary`. No roots are
configured; when an eligible URL answers `401`, the boundary tries to establish its storage root **before**
any login or credential use, and only then lets providers authenticate:

```js
import { AutomaticCredentialBoundary, DPoPTokenProvider, ReactiveFetchManager } from "@jeswr/reactive-authentication"

const boundary = new AutomaticCredentialBoundary({
    eligible: url => url.hostname.endsWith(".solidcommunity.net"), // optional: which URLs may be discovered
    // traversal: "headers-only",                                  // never walk up the path
    // shouldTraverse: ({method, url}) => method === "GET",        // decide per 401
    // maxProbes: 4,                                               // HEAD budget per discovery (default 8)
})
const provider = new DPoPTokenProvider(callback, codeUi, asProvider, clientProvider, undefined, {context: boundary.contextKey})
const manager = new ReactiveFetchManager({providers: [provider], boundary})
await manager.fetch("https://alice.solidcommunity.net/private/notes.ttl") // discovers https://alice.solidcommunity.net/
```

1. **Link headers of that first 401** (no second request for the target): LWS `rel="https://www.w3.org/ns/lws#storage"`
   → storage description (`id`, type `Storage`) → its `StorageRoot` endpoint; Solid `storageDescription` →
   `pim:Storage` root; or the URL itself typed `Link: <http://www.w3.org/ns/pim/space#Storage>; rel="type"`.
   Roots must confirm the binding, be on the same origin and contain the URL.
2. In the default `"ancestors"` mode (and when `shouldTraverse` agrees), a write whose 401 has no Link headers
   gets one unauthenticated `HEAD` of the target. `traversal: "headers-only"` disables this fallback target
   probe and ancestor traversal; it still fetches a storage description the 401 advertises and `HEAD`-confirms
   that description's root.
3. **Solid ancestor traversal** (default; disable with `traversal: "headers-only"`): unauthenticated `HEAD`s
   of each parent container, nearest first, up to the origin root and `maxProbes`, stopping at the first
   container typed `pim:Storage`.

Discovery requests send no cookies, caller headers or credentials, never follow redirects, and require HTTPS
(`allowInsecureHttp` for local development). Without a verified root the `401` is returned and nothing is
disclosed. Roots are kept in memory for `lifetimeMs` (default one hour, at most `maxRoots`), and can be
inspected (`roots`) or dropped (`delete`, `clear`); in-flight discoveries are discarded after `clear` or
logout. Responses that are not `401` pass through without discovery. `boundary.contextKey` gives providers
the same roots for session grouping. A discovered root bounds *where* credentials may go; it is not user
consent to sign in there — use `eligible` or `approve(root, url)` to add such a policy. Servers that hide
Link headers from CORS or refuse unauthenticated `HEAD` cannot be discovered (fail closed). `eligible` is
checked on every request, so a discovered root never authorizes URLs the predicate excludes.

Limitations: storage descriptions must be on the resource's origin, so separately hosted LWS storage
descriptions are not accepted automatically (use a static `CredentialBoundary` for them). A remembered root
covers all its descendants until `lifetimeMs` elapses or it is removed with `delete(root)`/`clear()`; a more
specific storage advertised under it later is not re-discovered in the meantime.

## Solid-OIDC with UMA authorization servers

Servers answering `WWW-Authenticate: UMA as_uri="…", ticket="…"` (Solid-OIDC §9.1–9.3, UMA 2.0 grant) need
`SolidUmaTokenProvider`: it pushes the DPoP-bound ID token to the (trusted — default: same origin as the
resource) UMA authorization server with the permission ticket and presents the RPT with fresh DPoP proofs.
`DPoPTokenProvider` does not answer UMA challenges. UMA claims gathering (`need_info` with `redirect_user`)
is not automated: it fails with `UmaAuthorizationError` carrying the hint, without retrying.

## Standard OAuth: Google, Microsoft and other providers

`OAuthBearerTokenProvider` attaches `Authorization: Bearer` tokens for **one API** from an `AccessTokenSource`.
Its `resources` boundary is required and checked on every request (independently of the manager's boundary),
it answers only unauthenticated or `Bearer` challenges, and nothing is taken from a challenge: issuer, client,
scopes and audience are fixed configuration. Rejected tokens are renewed once; logout ignores late results.

| Source | Use for | Notes |
| --- | --- | --- |
| `GoogleTokenSource(google.accounts.oauth2, {clientId, scopes})` | Google APIs in the browser | Wraps [Google Identity Services' token model](https://developers.google.com/identity/oauth2/web/guides/use-token-model). No refresh tokens in browsers: call `authorize()` **from a click** (it calls `requestAccessToken` synchronously; one authorization at a time, abortable); reactive retries reuse the cached token or throw `InteractionRequiredError`. Each authorization has its own SDK callbacks, so late or stale callbacks are ignored. Partial scope grants, popup failures, OAuth errors and responses without a Bearer token and positive lifetime reject with `AuthorizationFailedError`. `loginHint` is advisory, not account enforcement. With `revokeOnForget`, `forget()` clears local state first, then reports Google's revocation outcome. Types checked against `@types/google.accounts` in the package `typecheck` script. |
| `MsalTokenSource(msal, {scopes})` | Microsoft Graph / Entra ID APIs | Wraps your `PublicClientApplication` (not a dependency of this library; types checked against `@azure/msal-browser` 5 in the package `typecheck` script). `acquireTokenSilent` first, `forceRefresh` only after the token it handed out was rejected; only interaction-required errors become `InteractionRequiredError`, for a click-driven `authorize()` (one popup per MSAL instance). The `account` selector is authoritative and yours to update after the user picks an account (e.g. `loginPopup` + `setActiveAccount`); results for another account, empty tokens and invalid expiries are refused; abort/logout settle immediately and discard late SDK results. MSAL owns the cache and tenant/issuer validation. MSAL v5 popups need a dedicated redirect page calling `broadcastResponseToMainFrame()` ([`microsoft-redirect.html`](examples/microsoft-redirect.html)). |
| `OAuthCodeSource({issuer \| authorizationServer, clientId, redirectUri, scopes, resource?, audience?, prompt?, codeProvider})` | Any OAuth 2.0 / OIDC provider | Authorization code + S256 PKCE for a registered client: HTTPS authorization endpoint, state, issuer and exact redirect-URI checks (fixed query parameters kept, no fragment); Bearer tokens only; refresh (rotating or not) when issued. Plain OAuth needs no `openid` and gets no automatic `prompt`, even with `offline_access`; with `openid`, nonce, issuer and audience of the ID token are validated and `identity()` reports its claims. `resource`, `audience` and `prompt` are options (not `parameters`), and every token-affecting setting keys the cache. Operations are bound to logout from their start, discovery included. `clientSecret` is for server-side code only and refused in browsers and workers. |

Register the app with the provider first: its redirect URI (Entra ID: type *Single-page application*, so the
token endpoint allows CORS; Google: *Authorized JavaScript origins*), and the API scopes. Give each API its own
source and `resources`, so a Google token never reaches Graph and vice versa. An API access token authorizes
calls; it is **not** proof of who signed in to your app — use OpenID Connect (`openid` in `OAuthCodeSource`,
Sign in with Google verified by your backend, or MSAL's ID token) for app identity. `forget()`/`logout()` are
local; provider sign-out (`logoutPopup`, Google revocation) is the application's decision. Examples:
[`google-api.html`](examples/google-api.html), [`microsoft-graph.html`](examples/microsoft-graph.html),
[`oauth-generic.html`](examples/oauth-generic.html), [`oauth-server.js`](examples/oauth-server.js). These adapters
are tested against local fixtures and SDK fakes, not live Google or Microsoft registrations.

## Issuer hints from other applications

`readIssuerHint` / `HintIssuerProvider` handle OpenID third-party-initiated login (`?iss=…&login_hint=…`);
`readWebIdHint` / `WebIdHintIssuerProvider` handle `#autologin/<WebID>` links. Both are used once and only
after application approval (the WebID before its profile is fetched, then exactly one of its issuers);
otherwise the fallback (e.g. `<idp-picker>`) is asked.

## LWS

```js
import { CredentialBoundary, DidKeySource, LwsTokenProvider, ReactiveFetchManager } from "@jeswr/reactive-authentication"

const manager = new ReactiveFetchManager({
    // Active suites: OidcIdTokenSource, SamlAssertionSource, SelfIssuedJwtSource (controlled identifiers).
    // DidKeySource implements the discontinued did:key draft (did:key subjects also work with the CID suite).
    providers: [new LwsTokenProvider(await DidKeySource.generate())],
    boundary: new CredentialBoundary(["https://storage.example/root/"]),
})
```

On `401` with `WWW-Authenticate: Bearer resource_metadata="M"` and
`Link: <S>; rel="https://www.w3.org/ns/lws#storage"`, the provider follows
[LWS discovery](https://www.w3.org/TR/2026/WD-lws10-core-20261023/#discovery-validation-by-a-client)
and [RFC 9728 §3.3](https://www.rfc-editor.org/rfc/rfc9728.html#section-3.3).
It retrieves same-origin PRM without credentials or redirects, compares its `resource` exactly to the
serialized `Request.url` with fragment stripped and query kept, and verifies S's same-origin, containing
StorageRoot using this package's storage discovery. The first listed AS accepted by
`trustAuthorizationServer` is selected (default: any listed AS). AS metadata at
`/.well-known/lws-configuration` must identify that issuer and must not redirect. Only then is a credential
obtained and exchanged with `resource=S`; the access token is presented as Bearer and cached per AS, S and
credential context until 30 seconds before expiry, with session fencing, rejection renewal and logout.
If the response omits `expires_in`, the token is used only for the current request and is never cached,
including when the access token is a JWT. Older cache entries without an expiry are discarded.

Legacy `Bearer as_uri="…", realm="…"` remains enabled by default: its AS and realm must share the resource's
origin unless explicitly trusted through `trustAuthorizationServers` or `trustBindings`, and containment
is checked before exchange. Set `new LwsTokenProvider(source, {legacyLwsChallenge: false})` to ignore legacy
challenges. When both forms occur, `resource_metadata` takes precedence; failed validation never falls back.

For the OpenID suite, construct one `SessionFence` and pass it to `OidcIdTokenSource`, `LwsTokenProvider`
and `ReactiveFetchManager`. The source requires an explicit fence, and the LWS provider rejects a source
whose fence differs from its own. See [`examples/lws-openid.js`](examples/lws-openid.js).

## Logout, persistence and multiple tabs

```js
const caches = createBrowserCaches("my-app/v1/account-1", {persistSessions: true})
const provider = new DPoPTokenProvider(callback, codeUi, asProvider, clientProvider, caches.token, {
    namespace: "my-app/v1/account-1", sessionStore: caches.sessions, fence: caches.fence,
})
const manager = new ReactiveFetchManager({providers: [provider], boundary, fence: caches.fence})
await manager.logout() // aborts in-flight upgrades and fences writes in every tab sharing the namespace
```

- `createBrowserCaches` keeps issuer/metadata/storage mappings in IndexedDB with a TTL (default one hour), client
  registrations and tokens in memory, and optionally **refresh-only** sessions in IndexedDB: refresh token,
  non-extractable DPoP key and client — never access or ID tokens. Reloads restore sessions with a refresh
  grant and no window (`provider.restore(request)` reports the identity without starting a flow).
- A rotating refresh token is consumed at most once across requests, tabs and workers (Web Locks); the
  durable record is authoritative and written before memory; a failed write leaves nothing usable.
- Logout increments a generation kept in IndexedDB, aborts in-flight work locally and (via BroadcastChannel) in
  other tabs, and clears stores; credentials from an older generation are never used. Refresh tokens known
  to the instance are revoked (RFC 7009) when the server supports it, after local cleanup releases the fence
  lock. Each revocation has a five-second deadline and aborts on timeout; failures reject logout after local
  state is cleared. Logout does not end the session at the identity provider.
  `OidcSessionOptions.revocationSignal` lets an owning instance cancel revocation requests, stalled
  response bodies and their deadlines on disposal. Aborting it alone does not purge session stores;
  an explicit logout still performs its local cleanup before revocation.
- With `preserveRefreshOnFailure`, rotation replaces the durable record in one write under the existing
  refresh lock and fence commit, before profile revalidation. Readers see the old or replacement record,
  without a deletion gap. A failed replacement removes the consumed credential and propagates the error.
- `OidcSession.identity()` returns `undefined` if logout supersedes its session while a cache or durable
  store read is pending. Store failures still reject the lookup; reading identity never starts a login.
- Namespaces isolate applications, client configurations and accounts; they are a convention, not a security
  boundary against same-origin scripts. Non-extractable keys prevent export, not use, by malicious same-origin
  JavaScript ([OAuth 2.0 for Browser-Based Applications](https://www.rfc-editor.org/rfc/rfc10017.html)).
- Storage failures reject; there is no silent fallback to memory.

### Supplying the client-credentials DPoP key

`ClientCredentialsTokenProvider` generates a fresh non-extractable DPoP key for every grant. A Node
agent that must resume a session in another process can pass `generateDpopKey(as)` instead: it is
called once per grant and returns the `CryptoKeyPair` to bind the token to. Generate an extractable
pair, retain its JWK, and return a non-extractable import (as `importServerDpopKey` does): the pair
must be a signing pair with a non-extractable private key and an exportable public key. A factory
that throws, or returns anything else, fails the grant before the token request is sent. Whether the
two halves belong together is not checked: a mismatched pair is sent, and the server rejects its
proof, so the grant fails after the
token request is sent. Without the option nothing changes. `@jeswr/pod-auth/node` uses this for its
opt-in `sessionStore`; browser code should not.

## Service workers

`installReactiveAuthentication(self, {boundary, providers})` (from `@jeswr/reactive-authentication/service-worker`)
authenticates fetches of controlled pages inside the boundary. `providers` may be a per-tab factory so that
popups open in the tab whose request needs them (`bridge.forClient(clientId)`); the page runs
`ReactiveFetchWorkerManager` to answer validated interaction requests. See [`examples/service-worker/sw.js`](examples/service-worker/sw.js) and [`page.html`](examples/service-worker/page.html).

For the default `redirect: "follow"`, a browser-hidden authenticated redirect is reported as a synthetic
`300` response with a plain-text explanation, `Cache-Control: no-store` and no `Location`. Its target and
the write's outcome are unknown; check the outcome before retrying. The worker never replays the request
to discover the target. Explicit `redirect: "manual"` returns the opaque redirect unchanged, and
`redirect: "error"` rejects.

## Local development

Plain-HTTP servers (e.g. Community Solid Server on `http://localhost:3000`) need explicit opt-ins, which also log
a warning: `{allowInsecureRequests: true}` for components making OAuth/discovery requests, and
`new CredentialBoundary([...], {allowInsecureHttp: true})`. Never enable them in production.

## Migrating from 0.1.x

- `new ReactiveFetchManager(providers)` → `new ReactiveFetchManager({providers, boundary})`.
  `CredentialBoundary.unrestricted()` reproduces the old "upgrade any 401" behaviour and is deprecated.
- Custom element classes moved to `@jeswr/reactive-authentication/elements`; `registerElements` is unchanged.
- `BearerTokenProvider` and `dist/reactive-fetch-worker.js` were removed (hard-coded issuers, insecure HTTP,
  non-functional worker); use `DPoPTokenProvider` and `installReactiveAuthentication`.
- `ClientCredentialsTokenProvider(asProvider, clientId, clientSecret, options)`.
- Supplied (shared or persisted) credential caches and session stores need a `namespace` and a shared `SessionFence`. Credential cache keys changed,
  so previously persisted credential records are not reused (reauthorization).
- Full list and rationale: [upstream resolution](docs/upstream-resolution.md#deliberate-migration-changes).

## Documentation

- [Protocol support, sources and draft limitations](docs/protocols.md)
- [Architecture and review guide](docs/architecture.md)
- [Upstream issue and PR resolution](docs/upstream-resolution.md)
- [Interoperability testing](docs/interoperability/README.md): real local servers (CSS, Keycloak, NSS, Solid
  Nextcloud, PHP Solid Server, Manas), hosted pod providers, OAuth/OIDC providers, Google/Microsoft SDKs and LWS
- API reference: `pnpm --filter @jeswr/reactive-authentication run docs` (TypeDoc)

## Development

```sh
pnpm --filter @jeswr/reactive-authentication run lint
pnpm --filter @jeswr/reactive-authentication run build
pnpm --filter @jeswr/reactive-authentication run typecheck
pnpm --filter @jeswr/reactive-authentication run test  # Vitest, local fixtures, 100% coverage required
pnpm --filter @jeswr/reactive-authentication run test:browser
pnpm --filter @jeswr/reactive-authentication run test:browser:regressions
```

Install the matching browser with `pnpm --filter @jeswr/reactive-authentication exec playwright install chromium`.
Browser tests use local mock servers. Live interoperability and Docker-backed local-server suites remain
explicit commands (see `docs/interoperability`); they are not part of the unit gate.

The demo (`index.html`) runs from a static server rooted at this package directory after building.

Requires Node.js 24.5 or later (Web Locks). TypeScript stays on 6.x until typedoc supports TypeScript 7
(see [#34](docs/upstream-resolution.md)).

## History and license

The paradigm originates in [@langsamu](https://github.com/langsamu)'s research project
[Solid Explorer](https://github.com/langsamu/solid-explorer/) and was expanded by
[@hellikopter](https://github.com/hellikopter) and [@langsamu](https://github.com/langsamu) in
[.NET ReactiveAuthentication](https://github.com/ReactiveAuthentication/ReactiveAuthentication). This version
builds on [solid-contrib/reactive-authentication](https://github.com/solid-contrib/reactive-authentication).
MIT licensed; see [LICENSE](LICENSE).

## What a provider must send

Before a code is used, the answer must name the provider the sign-in was started with (`iss`, RFC 9207). An answer
that names another provider, or none, is refused with `ProviderNotIdentifiedError` (`issuer`, `reason`). A short
reviewed list in `src/serverQuirks.ts` names the public issuers known to leave `iss` out; it currently holds only
`https://datapod.igrant.io`. Community Solid Server 7 and later, Node Solid Server 6 and Inrupt send it. Community
Solid Server 5 and 6 do not, and need an upgrade.
[Which providers name themselves](docs/protocols.md#which-providers-name-themselves-in-the-answer) has the evidence and
what is not known.

Where DPoP is on (the default for Solid), every code, refresh and client-credentials response must say
`token_type: DPoP` in any letter case, or it is refused with `UnboundTokenError`. Node Solid Server labels bound tokens
`Bearer`; for the reviewed issuers in the same file, such a token is accepted only when it names this client's key.
Set `dpop: false` on a session for a provider that issues plain Bearer tokens.

Both messages are written for the person signing in. `ProviderNotIdentifiedError` and `UnboundTokenError` extend
`ReactiveAuthenticationError`.

## Server login brokers

`createServerOidcClient` supplies a split authorization/callback/refresh flow to `pod-auth/node`.
It uses oauth4webapi for discovery, S256, state/nonce, signed ID-token validation and DPoP.
By default, callback and refresh ID tokens must identify an HTTPS WebID whose RDF profile lists
the validated token's `iss` as `solid:oidcIssuer`. This applies to both the `webid` claim and the
`sub` fallback, including configurations whose URL normalizes host case or the default port.
Verification requires a separate `profileFetch` transport: construction fails before discovery
when it is missing. It **must enforce SSRF protection**, rejecting private/loopback addresses,
pinning validated DNS answers, checking every redirect target and honoring AbortSignal.
The engine does not implement that network policy and never falls back to the caller's `fetch`.
For example, a Node broker that already depends on `@jeswr/guarded-fetch` can supply
`profileFetch: createNodeGuardedFetch({ maxBytes: 256 * 1024, timeoutMs: 8_000, maxRedirects: 0 })`
from `@jeswr/guarded-fetch/node`.

Profiles are fetched without credentials, with at most five HTTPS redirects, a 256 KiB streaming
byte cap (also checked against Content-Length) and one eight-second deadline across fetching,
redirects and body reading. The engine requests and parses **Turtle only**; JSON-LD-only profiles
are unsupported. The package has no fetch-rdf dependency and this maintenance change adds none.
Missing trust or retrieval failures reject the grant before installing credentials.
`verifyWebId: false` skips this profile check only; use it only when the caller independently
verifies the WebID-to-issuer binding, for example through guarded fetch-rdf with content negotiation.

**Refresh rotation and profile failures:** the OP may already have consumed the supplied refresh
token and issued its replacement before a profile fetch or trust check fails. In that case this
API throws and does not return the rotated tokens; retrying the old refresh token is unsafe and
may revoke the OP session. Brokers using engine verification must require a new login after that
failure. Brokers that need to retry transient profile verification independently must use
`verifyWebId: false`, persist returned refresh rotation before their own profile check, and keep
resource access blocked until verification succeeds.

The broker owns encrypted pending-state and private-JWK envelopes, single-use callback consumption,
refresh CAS, durable retirement and session liveness. A server signing key is exported once for its encrypted
JSON vault, then imported non-extractably; browser sessions retain CryptoKey persistence.
Resource bodies have an abortable 10 MiB replay cap and nonce challenges retry once.
Pass `allows: (url: URL) => boolean` to bound resource requests, for example
`allows: url => url.origin === "https://pod.example"`. A denied URL throws before buffering or
sending the request; the predicate is checked again immediately before every resource send,
including DPoP nonce retries and LWS Bearer retries. Without `allows`, **there is no resource
boundary**: `fetch()` attaches credentials to any requested URL, and the caller must enforce scope.
The predicate does not govern issuer discovery, WebID profiles or token exchanges; `fetch`
governs discovery/exchanges and the required `profileFetch` governs profile network policy.
With `lws: true`, resource challenges also route through `LwsTokenProvider`, exchanging the
current verified OIDC ID token (URI `sub` and matching client `azp`) for a storage-audience
Bearer token. Exchanged tokens stay in
memory; a missing or expired ID token fails closed. `lws: true` requires a
`trustAuthorizationServer` policy deciding which authorization servers may receive the ID token;
construction throws before discovery when it is absent. The broker must enforce session liveness
on its injected transport, including discovery, exchange and Bearer retries.
