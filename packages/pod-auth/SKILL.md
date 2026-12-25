---
name: pod-auth
description: Use when integrating @jeswr/pod-auth login, multi-account managers, bounded auth.fetch, resource grants for items shared from other pods, restore, React sessions, Node agents, CSS self-registration or Client Identifier Documents, or migrating deprecated suite client authentication.
---
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- // AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Claude Sonnet 5.5 -->
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Claude Opus 5.5 -->
<!-- AUTHORED-BY Claude Fable 5.2 -->
<!-- AUTHORED-BY GPT-6.3-Astra (OpenAI Codex) -->

# Work with `@jeswr/pod-auth`

Use this package for new suite client authentication. It owns session policy over the imported
`@jeswr/reactive-authentication` protocol engine. It supersedes the current-integration guidance in
[`skills/solid-reactive-authentication`](../../skills/solid-reactive-authentication/SKILL.md), which
routes existing integrations to the current packages and historical references.
Read [README.md](./README.md) and `src/types.ts` for the implemented API; do not infer APIs from the
published 0.1.x package or copy its providers into applications. This workspace package remains
private and experimental pending conformance.

`@jeswr/pod-auth/node` also exports `createNodeOidcClient` for server-side brokers (mcp-oauth's
pod sessions). It delegates split server authorization to reactive-authentication. Its sensitive
state and original private JWK envelope belong only in an encrypted server vault with callback consume,
refresh CAS and durable retirement. Signing keys are imported non-extractable; browser key storage is unchanged.

## Quick reference

| Entry point | Use |
| --- | --- |
| `@jeswr/pod-auth` | `createPodAuth`, credential-bounded fetch, UI hooks and session lifecycle |
| `@jeswr/pod-auth/react` | Optional `PodAuthProvider` / `usePodAuth` lifecycle mirror |
| `@jeswr/pod-auth/accounts` | `createAccountManager`, independent account sessions, local switching and restore |
| `@jeswr/pod-auth/node` | `forClientCredentials` and `forCid` agent factories; opt-in `sessionStore`, `restoreClientCredentials`, `restoreCid` and `fileSessionStore`; `createNodeOidcClient` and `storageDescriptionRoots` (LWS realm checks) for server brokers |
| `@jeswr/pod-auth/testing` | Node-only mock OP, mock LWS AS and memory store |
| `@jeswr/pod-auth/directory` | Provider metadata, WebID/provider address resolution and recent providers |
| `@jeswr/pod-auth/registration` | CSS v7 self-registration, previews, progress and typed partial failures |

```ts
import { createPodAuth, type PodAuthOptions } from '@jeswr/pod-auth';

// Supply application UI that returns the complete callback URL and honors cancellation.
declare const ui: PodAuthOptions['ui'];

const auth = createPodAuth({
  clientId: 'https://suite.example/.well-known/solid-client-id.jsonld',
  redirectUri: 'https://suite.example/auth/callback.html',
  boundary: { roots: ['https://pod.example/alice/'] },
  ui,
});

await auth.restore();
await auth.login({ webId: 'https://id.example/alice#me' });
const response = await auth.fetch('https://pod.example/alice/private');
const identity = await auth.identity();
```

For a cancel button, pass `auth.login(hint, { signal })`. Aborting aborts `ui.getCode` and the
attempt's requests; the call rejects once the attempt has wound down. Stored sessions stay unless a
grant had already arrived, which pod-auth then discards with a full `logout()`. Don't call `logout()`
yourself to cancel, since it purges every stored session.

Pass `auth.fetch` to [storage-client](../storage-client/SKILL.md),
[storage-capabilities](../storage-capabilities/SKILL.md) and
[pod-notifications](../pod-notifications/SKILL.md). Read the
[LWS differences](../../skills/lws-vs-solid/SKILL.md) for storage and grant semantics.

Construct one core per application session. `ui.getCode` must return the complete callback URL,
including `state`, `code` and `iss` (a code without `iss` is refused), honor cancellation and own popup/redirect cleanup. Choose among
advertised issuers explicitly; omitting the chooser for multiple issuers throws `AmbiguousIssuerError`.
Same-hint concurrent login is single-flight; different hints reject while login is pending. Log out
before switching accounts on the same core, or use the account manager below. Pass `login(hint, { expectRemembered })` with the `remembered()` result the
sign-in decision used: pod-auth refuses before authorization if the pointer differs and compares the
pointer and stored grant owner again under the namespace mutation lock before publishing the grant
owner and the pointer, rejecting with `OwnershipChangedError` after discarding only that attempt's new
grant. Use `reauthorize: true` (WebID hints only, same account only) to replace a grant whose refresh
persistently fails with something other than `invalid_grant`; it bypasses only its own context's
stored credential, and logout/retirement keep reading (and revoking) every credential. Within a login attempt, a rejected identity
also discards only the attempt's own new grant (locally, unrevoked), never other contexts' grants, the
owner or the pointer. Outside an attempt (a later upgrade authenticates a different identity, or a
restore's engine identity contradicts the pointer) it signs out as `logout()` does: every catalogued
grant is revoked, then all grants, the owner and the pointer are cleared. `identity()` reads claims only; it never refreshes, contacts an issuer or
returns credentials. Public profile reads are not proof of authentication.

Use the pure `./directory` entry point for shared sign-in address handling. `KNOWN_PROVIDERS` is deeply
frozen; `providersFromConfig` returns copies from comma-separated HTTPS URLs or a fallback directory.
`classifyLoginInput` checks URL shape without network; `resolveLoginTarget` tries both interpretations
using only the supplied pristine public fetch, honors abort, and caps responses at 1 MiB. It throws
`InvalidLoginAddressError` (a `TypeError`) for invalid URLs or `NotALoginAddressError` for failed probes.

```ts
import type { PodAuth } from '@jeswr/pod-auth';
import { resolveLoginTarget } from '@jeswr/pod-auth/directory';

declare const auth: PodAuth;
declare const address: string; // What the user typed.
declare const publicFetch: typeof fetch; // A pristine, credential-free fetch.

const target = await resolveLoginTarget(address, { fetch: publicFetch });
const hint = target.kind === 'webid'
  ? { webId: target.webId }
  : { issuer: target.issuer };
await auth.login(hint);
```

`createRecentProvidersStore(storage)` keeps at most five public HTTPS issuers, deduped and most recent
first; storage failures are harmless. Providers use monograms by default; host-supplied `label` and
`iconUrl` are opt-in. Re-verify default provider and sign-up addresses live before release.

## Preserve the credential boundary

- `auth.fetchFor({ webId, issuer }, { extraResourceOrigins: [BUILD_TIME_ORIGIN] })` pins a fetch
  to the current session for explicit non-pod resource servers. Require canonical HTTPS origins
  (no trailing slash, userinfo, path, query, fragment, wildcard host or URL normalization).
  Refuse the selected issuer's own server and every advertised endpoint's server (`*_endpoint`,
  `*_uri`, `mtls_endpoint_aliases` values; `sameServer`) whatever the path, even on other origins; protocol transport alone owns them.
  Never derive them from pod data or a challenge. Extra-origin 401s never emit the `challenge`
  event. `FetchAccount.subject`, when given, must match. Extra resources reuse the same in-memory Solid grant, context,
  DPoP key, generation fence and refresh lock; they refuse redirects, omit cookies, and cannot
  start UI or exchange LWS/UMA credentials. Their origin boundary is separate from `auth.fetch`
  and `Identity.storages`. Normal pod requests keep normal provider routing, but non-interactively
  (a 401, never a sign-in). Handles fail after logout/relogin, cross-realm supersession or a transition to LWS; recreate after restore.
  Reject extra origins for every LWS session, including human sessions with an underlying Solid
  grant, and for agents. P2-PUSH-RELAY §3 P2 defers LWS-only relay authentication to MOB-P2g.

- Use the unbound `auth.fetch` throughout the SDK. Preserve global fetch; never call `registerGlobally`.
  Construct auth after installing the intended pristine transport in tests. Protocol discovery,
  registration, token and refresh HTTP must never recurse through a credential-attaching wrapper.
- Keep the engine's `verifyWebId: true`: before storing a Solid session or reporting its identity,
  it requires the returned WebID's profile to list the issuer as `solid:oidcIssuer`, compared with
  `sameIssuer`, through the non-reactive protocol transport. An unlisted issuer throws the engine's
  `IssuerNotAuthorizedError` (`webId`, `issuer`), re-exported unchanged by pod-auth and propagated from
  `login()`. Profile fetch and parse failures keep their existing errors. Issuer-only login reads the
  profile once; WebID hints retain discovery and claim-equality checks. Do not duplicate the engine check.
- Credentials attach only within configured static roots or authenticated WebID-profile storage roots.
  `boundary.automatic: false` selects static-only behavior. `boundary.eligible` restricts both kinds.
  `boundary.storageEndpoints` names exact (or trailing-`/` prefix) paths on each verified storage's
  origin, for server APIs outside the pod folder; they share that storage's grant and stay out of
  `Identity.storages`. Use it only for endpoints of the server that hosts the storage.
- `preemptive: true` sends credentials first, only to the account's own storage: use it for `WAC-Allow` (CSS pod roots are public). `accessAboveStorage(storage, { signal })` alone sends them above a storage: a HEAD for a random name beside a WebID-learned storage (sent again only for a DPoP nonce), for pod-access's `signedInAbove` (README). Never widen it, and never read a 401 as `"closed"`: only a 403 to the token counts, and it assumes the server, not a proxy that refuses every token, decided it. Its deadline must never reach a token refresh: cutting one off after rotation loses the new refresh token.
- `auth.fetch` and `auth.fetchFor` buffer bodies for replay after a 401; bodies over `maxReplayBodyBytes` (default
  16 MiB) reject with `ReplayBodyTooLargeError` (`maxBytes`) before sending. Streams are cancelled
  once past the limit, never buffered whole. A `Blob`/`File` body is replayed as it is and never
  buffered, so upload files as a `File` instead of raising the limit. Node agents
  (`forClientCredentials`, `forCid`) keep the default.
- Give background readers (thumbnails, prefetch, sync) `auth.nonInteractiveFetch` (manager:
  `nonInteractiveFetch`, `fetchFor(webId, { interactive: false })`). It never calls `ui.getWebId`,
  `ui.chooseIssuer` or `ui.getCode`, including `prompt=none`; it returns the challenged 401 instead.
  Cached tokens, refresh grants and UMA/LWS exchanges still run. The engine carries the choice as
  `TokenProvider.upgrade(request, challenge, { interactive: false })` and `OidcSession.get(...,
  "never")`; pod-auth refuses pickers before upgrading when no account or (WebID hints) no cached
  issuer exists. Never emulate it with a global "authorizing" flag in `ui.getCode`.
  Do not trust an origin merely because it hosts the issuer/WebID or returned a 401. Excluded or
  public resources must not prompt; unverified 401s remain 401s.
- Automatic roots load on login/restore from `pim:storage` assertions naming the exact authenticated
  WebID, optionally through its linked LWS/Solid description. Call login/restore first when there are
  no static roots. Identities without WebIDs, including CID agents, need configured storage roots.
  Description-advertised roots require a container URL on the identifier's origin and an unauthenticated,
  non-redirected HEAD confirming a Solid `pim:Storage` type Link or exactly one LWS storage Link back to
  that identifier. Even an ancestor containing the identifier needs confirmation. Drop invalid,
  foreign-origin, non-container and unconfirmed claims silently. Reuse the engine's `head`, `describes`,
  `selfIdentifiedSolidRoot` and `parseLinks` helpers; never trust a profile-linked description alone.
- Only when the profile has no `pim:storage` about the WebID (CSS 7 default profiles), learn at most
  one root from the server that served the WebID document, failing closed (nothing learned) on any
  doubt: evidence may narrow, never widen. Skip it after any profile redirect, same-origin included,
  or a browser-hidden one (`profile-redirected`), and when the profile response does not describe the
  document or has several or a cross-origin `solid:storageDescription` link (`storage-unconfirmed`).
  Read the single same-origin description first; a failed description (transient:
  `discovery-failed`) or one claiming no container holding the document learns nothing and never
  falls back to the walk. Then HEAD the document's ancestors that hold the WebID document (at most
  ten), nearest first. Before any container is passed: a self-identified `pim:Storage` (2xx/401/403)
  wins; a claimed container answering 401/403 is the private storage; a readable claimed untyped
  container contradicts the whole description; readable unclaimed untyped containers are passed; an
  unclaimed 401/403 container is passed only when it is the document's own container and not the
  origin root; any 404, redirect, 5xx, 429 or network failure stops with nothing. After any container
  is passed, accept only a nested pod: self-identified on a 2xx, not itself claimed, not the origin
  root, strictly inside a claimed container (CSS `default.json` claims `/`; Alice must get `/alice/`,
  and `/solid/alice/` behind `-b .../solid/`). Any claimed container, typed `/`, typed 401, or typed
  container without a description past a passed one learns nothing (a claimed `/solid/` above a
  private `/solid/alice/card` pod root must never be learned). One exception, for new CSS `file.json` pods:
  a claimed root whose document is exactly `<root>profile/card`, which is the only claimed container
  holding it and serves the description itself, is learned (typed or 401, never the origin root). The origin root is learned only for a pod with its own hostname (README: description link on the hostname directly above, document at `/profile/card`, root typed on a 2xx). Never widen to another origin, a
  sibling, a descendant, or a readable
  container that does not self-identify. Report the outcome in `Identity.storageDiscovery`
  (`profile`, `storage-description`, `storage-type`, or `none` with `no-storage-declared`,
  `profile-redirected`, `storage-unconfirmed`, `discovery-failed` or `storage-ineligible` plus
  `declaredBy`) so apps can explain anonymous pod access; `none` means no automatic root (configured
  `boundary.roots` still apply).
  Never use `AutomaticCredentialBoundary` to authorize response-asserted roots: a target's type Link,
  storage Link/description, ancestor HEADs, challenge realm/AS or redirect destination is not a grant.
- Require UMA `as_uri` to use the requested storage's origin or an explicitly configured root's
  origin (`boundary.trustUmaAuthorizationServer`); a learned storage's AS cannot receive another
  storage's claim token or supply its RPT. Keep UMA's RPT context keyed by boundary storage and
  captured account selection, separately from the OIDC session context. Restore may share the OIDC
  session across storages but must never share their RPTs. Translate the captured UMA context only at
  the shared-session read, preserving account validation and fences.
- Apply the boundary's explicit AS-origin policy to both LWS discovery forms, including CID
  composition. Exchange endpoints must use granted origins and reject redirects. LWS audiences
  must stay inside an existing grant, directly or through a description rooted within it; metadata
  can only narrow authority. Refuse before sending claim/subject tokens to untrusted endpoints.
- Resource grants (`grantResource`, README "Open a resource shared from another pod") are the only
  consented foreign-credential mechanism; never add a second one. They live in a third
  `consented` CredentialBoundary inside `createBoundary`: included in `allows`/`contextKey`, never
  in `roots()`, `storages()`, `trustsOrigin`, AS/LWS trust (`allowsOwn`) or login contexts.
  Requests starting in a grant use `redirect: "error"` (index.ts `confined`), and a granted
  upgrade neither renews the shared session nor becomes `sessionRequest`. Their Solid session context aliases
  the account's primary root (`contextFor`); UMA/LWS contexts stay per grant and stay untrusted.
  Validate grants before network, re-validate synchronously at `consent` after awaits, fence on
  the boundary generation and account, and clear them in `clear()`. Apps call it only from the consent
  click; the core refuses calls without browser user activation, unless `agreedBefore` says the app kept
  that consent for an exact resource (never a container). Grants are deduplicated by covering root (by
  the same root only with `exact` or `agreedBefore`) and never reference-counted: `revokeResource` ends a grant for every holder, so apps sharing one grant
  between views count holders themselves (documented in README and `types.ts`; no counting in the core,
  a revoke must stay fail-closed). Redirect confinement keys on the request's first URL: own storage redirecting into a grant is followed
  as normal (R582-4, info).
- Keep authenticated fetch's manual redirects and per-hop credential checks. Clear automatic roots
  on logout/session supersession, fence pending identity discovery, and reload profile roots on restore.
- Keep provider composition in `src/providers.ts`, ordered Solid-OIDC, UMA, then LWS. Share the Solid
  session and its fence with UMA and the LWS OIDC source. Keep protocol logic in the engine, including
  PKCE S256, state/nonce, DPoP binding, nonce retry limits and verified RFC 9728 / legacy LWS discovery.
- Require HTTPS for the production client ID. `{ dynamicRegistration: true }` is limited to a loopback
  callback outside production. `allowInsecureLoopback` permits only explicit development HTTP and is
  checked on every protocol hop. Browser callback origins must match the application origin.
- Native applications may explicitly set `nativeRedirect: true` with a private-use scheme callback
  such as `org.jeswr.suite:/oauth/callback`. This mode requires a lowercase reverse-domain scheme
  (suite-native's grammar); reserved schemes, authority (including empty `//`), credentials, relative
  paths, queries, fragments and URL normalization are rejected. HTTP(S) callbacks are rejected in
  native mode; omitting the opt-in retains the browser policy. Supply an HTTPS Client ID Document
  URL with `application_type: native` and the exact redirect registered; dynamic registration and
  `allowInsecureLoopback: true` are forbidden. Only the scheme callback skips the WebView-origin
  check (`capacitor://localhost` or `https://localhost` may host the app). `ui.getCode` still returns
  the complete callback URL with `code`, `state` and `iss`, and owns native cancellation/cleanup.
  The scheme URI stays in OAuth authorization/token parameters and the configuration namespace,
  never in a resource Request, boundary root or storage context. Without known roots, login uses
  `/.well-known/pod-auth/native-bootstrap` on the Client ID Document's HTTPS origin for its synthetic
  upgrade/context; that URL is never fetched or implicitly trusted. Verified storage roots alone
  gain resource access, and the first inherits the bootstrap session as in browser login.
- Fence login, refresh, restore, persistence and logout against stale work after each awaited boundary.
  Do not expose identity until credentials and refresh rotation are durable.

## Gate pod-auth's own requests (`fetch`)

`PodAuthOptions.fetch` (browser path; rejected with a CID subject) is called with one `Request` and must
forward it unchanged. It receives only body-less GET/HEAD requests with no Authorization, DPoP,
Proxy-Authorization or Cookie header, handed over with `credentials: "omit"` (classification never reads
`Request.body`): discovery metadata, the Client Identifier Document, the WebID profile (engine `verifyWebId`
and boundary learning), storage descriptions and their confirming HEADs. There is no JWKS read. Token
exchange, refresh, registration, revocation and every `auth.fetch` request stay on the global non-reactive
transport; never route them through it, and do not call the gate an enforcement point for token endpoints,
pod origins or browser redirect hops.
Guards around it: HTTPS/loopback first; the result must be a `Response`, must not have redirected unless
the request asked to follow (a non-follow response with an empty `url` is rejected as unverifiable, so return
the platform `Response` or restore `url`), and its body is read under a 1 MiB cap
(`InvalidInjectedResponseError`; a HEAD's `Content-Length` is not counted). Only the
engine's WebID read has its own 256 KiB cap and 8 s deadline, which includes your function's time, so refuse
promptly and prompt the user out of band. A rejection becomes `InjectedFetchError` (URL-free message, your
error as `cause`; only the attempt's own abort reason passes through). It can surface from `login()`,
`restore()` and `auth.fetch` (directly for refused challenge discovery; use `injectedFetchFailure(error)`
for wrapped paths such as a refresh that re-reads the WebID); `restoreAll()` emits `refused` and `PodAuthProvider` sets `error`. A refused
description GET or confirming HEAD fails login typed, does not mark the WebID learned, and discards the
attempt's new grant. A refusal never
drops a stored session (restore again after approving); a session dropped for a dead grant is still `null`;
a real issuer-verification failure behaves as before. WebID-hinted login lets the host approve the WebID
origin before authentication; issuer-only login needs approve-then-retry. Remote servers can steer which
origins the host is asked about, so show origin and reason and never auto-approve. Deferring WebID
verification in the engine is an unimplemented follow-up needing maintainer sign-off. See the README.

## Session lifecycle

`createAccountManager(options)` from `./accounts` owns one fresh core per account. Its synchronous
`accounts()` / `active()` snapshots contain public Identity values only. `add(hint?, { signal }?)`
uses a fresh session scope, DPoP key and boundary; failed/cancelled adds preserve existing state.
`add()` and the anonymous adapter's login reject `expectRemembered` and `reauthorize: true`
before authorization. Ownership-guarded login requires a direct core.
Duplicate WebIDs replace only their old scope and retain ordering. `switchTo(webId)` persists
the active WebID without network/navigation; `fetch` resolves the current active core at call time,
while `fetchFor(webId)` stays bound to that account. Unknown WebIDs throw `UnknownAccountError`.

`remove(webId)` uses `logout({ scope: 'session' })` on a core with a public `sessionScope`; never
use an unscoped core's all-sessions logout to remove one account. Each scope isolates credentials,
keys, restore locks and logout fences; metadata/capability caches may be shared by storage ID.
`restoreAll()` verifies each remembered pointer through its core's locked refresh/key validation,
isolates failures, and chooses the persisted active account or first restored. `rememberedActive()`
reports the active WebID that restore read before reselecting (null until a restore completes); it is
optional on the `AccountManager` type, so call it as `manager.rememberedActive?.()`. The pointer list is
not credential authority. `on('change', handler)` observes manager changes; `on('expired', webId => …)`
identifies the expired account. `authFor(webId)` exposes the real core; null supplies the anonymous
adapter. `dispose()` cancels work/releases cores without removing persisted credentials.
Match remembered pointers by WebID **and scope**, including stale removal and restore. Check durable
presence before cached credentials leave the core; missing pointers count as expiry for established
durable sessions. Fence asynchronous expiry checks against current identity and lifecycle generations.
Never await the network under the manager lock; re-read pointers under it before committing. Sign-out
records its scope as `ended` in the write that drops the pointer, before revocation; `restoreAll()`
finishes scopes a closed tab left. On a declined unlock (`UnlockRefusedError`) nothing changes; an unconfirmed revocation (`RevocationPendingError`) is retried by `restoreAll()` and `finishSignOuts()`, but after a declined unlock (`unlockRefused`) only by the next manager. An issuer's final refusal to revoke resolves and is told to `onError`. Disposal closes every owned core's listeners and deadlines at once.
Expiry supersedes the scope's generation and stays latched until explicit login establishes a session;
fetch and restore cannot revive cached authority. Check manager lifetime after remembered-list reads
and before constructing cores, and forward its signal into OIDC `restore({ signal })`.

Use suite-sdk's `AccountsProvider` / `useAccounts` for React consumers to follow the active core
through the existing PodAuthProvider. One account is simply a manager with one account; no
single-session fallback is needed. Existing PodAuthProvider integrations remain supported.

`restore()` reads a last-active pointer and redeems the refresh token under a Web Lock. Node's keyed
FIFO fallback coordinates only the current realm, not workers/processes; browsers without Web Locks
fail closed. Restore permits one `prompt=none` attempt through `ui.getCode` only after definitive
`invalid_grant`, never interactive fallback or an iframe. Initial interactive login requests consent.
Concurrent `restore()` calls share one attempt; `restore({ signal })` cancels only that caller's wait,
the shared attempt stops when every cancellable waiter has left, and a cancelled restore publishes no
identity and emits no `restore` event.

Persist only refresh records beside the matching non-extractable ES256 private key and exportable
public key, scoped by issuer/WebID/actual client ID and DPoP public key inside an application namespace.
Independent grants retain separate credentials and refresh locks even for the same account; refresh
rotation updates only its matching grant. Superseded grants stay discoverable for logout across reloads.
Discard unloadable, extractable, mismatched or non-ES256 keys before redemption.
Access/ID tokens and registrations remain
in memory. Preserve credentials/pointers on transient network/discovery/refresh failures; propagate
storage errors. Retain the verbatim ported `decideSilentRestore` decision and tests with attribution.

`refreshTokens` (MOB-P4 S12, native only) moves refresh tokens out of `storage.sessions`: records are
stored without `refreshToken`, the token is written to the store before its record, read for refresh or
revocation (never for `remembered()` or the restore presence check). Legacy records that still
hold a token migrate eagerly, once per instance, before the first non-logout read: every catalogued
credential, superseded and other contexts included. A token the store already holds for that grant
wins, and the record is only stripped. Never delete anything on a token store error: restore
rejects with the store's error and keeps pointer, record and token, so a refused unlock (`cancelled`,
`background`, `lockout`) leaves the user signed out but restorable. Restore passes its cancellation signal
as `get(grant, { signal })` (only during restore) so the store can dismiss an unlock prompt. Logout and `retireIfOwnedBy` purge an
unreadable grant without revoking it. Every credential deletion also deletes its token. Without the
option, records must stay byte-identical to the web format.

Native `reauthorize: true` grant replacement and retirement: read [session store details](references/session-stores.md). See `src/refresh-tokens.test.ts`.

`remembered()` reads only public last-active metadata and currently returns zero or one records. It
does not load credentials or contact the network. `logout()` revokes when advertised, purges stored
sessions/keys and the pointer across reloads, fences in-flight work, and emits `logout` even on failure.
Await cleanup; errors reject after cleanup attempts and notification. Clear application capability
caches on `logout`. Local logout does not sign out the OP browser session.

Reject an earlier login/restore result with `retireIfOwnedBy(identity)`, passing its `grantId` as well
as WebID/issuer. Never compose `remembered()`/`identity()` ownership reads with unconditional logout.
OIDC identities expose this public, opaque identifier; refresh preserves it and each new authorization
changes it. Any newly installed namespace grant advances the stored owner; refreshing an older grant
does not reclaim it. Retirement compares ownership and performs all logout cleanup/revocation under
the same exclusive namespace mutation lock used by credential commits (before the engine fence lock).
Web Locks coordinate cooperating tabs/workers with shared stores; Node's FIFO fallback covers only the
current realm; browsers without Web Locks fail closed. Direct storage edits/older library versions are
outside this coordination. Success returns `{ retired: true }` and emits logout; failures reject after
cleanup attempts. Skips return `{ retired: false, reason }` with `missing-grant`, `no-grant`,
`owner-changed` or `grant-changed`, without credential, fence or lifecycle changes. Agents return
`no-grant`. Issuer-only credentials remain private memory; their stored owner metadata contains no token.
`grantId` is an ownership tag, not a secret or capability. If retirement wins the mutation lock
before another tab's in-flight sign-in commits, it supersedes that sign-in and its stale commit
fails with `SessionSupersededError`. A sign-in that commits first makes the older retirement skip.
Retain the accepted Identity snapshot alongside application account state for sign-out and expired
reauthentication cleanup too. Reset that state only on `{ retired: true }`; diagnose `missing-grant`
and `no-grant` separately from the expected `owner-changed` / `grant-changed` concurrency skips.
External `PodAuth` implementers and test fakes must implement the required `retireIfOwnedBy` method;
this interface addition is a breaking change (see README).

`on('login' | 'restore' | 'logout' | 'expired' | 'challenge', handler)` returns an idempotent
unsubscribe function. Events carry identity snapshots and timestamps; observers cannot interrupt auth.
React consumers mount one `PodAuthProvider` with `auth` or `config` and read `usePodAuth()`. Restore
once across StrictMode replay, mirror core lifecycle events, fence late restore results against newer
events, and remove subscriptions on unmount. Keep action/fetch handles stable and React optional.
Use identity presence for authentication; agent identities may have no WebID.

## Node agents

`forClientCredentials` establishes a DPoP service session; `forCid` resolves an existing LWS CID and
signs its self-issued subject JWT. Both require non-empty explicit static boundary roots and keep
credentials in memory by default. They establish identity before returning. Client credentials report their
configured client identifier as subject; never infer a WebID from an opaque token.

Client-credentials persistence is strictly opt-in (`sessionStore`, README "Keeping a
client-credentials session across processes"). Keep these invariants:

- No `sessionStore`: the engine generates the DPoP key non-extractable and nothing is written. Only
  with a store does `agent-session.ts` generate an extractable ES256 pair, export the private JWK
  once, hand the engine a non-extractable import through `generateDpopKey`, and drop its copy once
  the token is written.
- The record holds issuer and client ID in the clear and, sealed with AES-256-GCM under an
  HKDF-SHA-256 key derived from the client secret (issuer and client ID bound in), the access
  token, expiry and private JWK. Keyed by a hash of issuer and client ID. Never the client secret,
  a CID key, a WebID, roots or "verified" claims. Tokens without an expiry or with more than 24
  hours left are not stored. Never store an unsealed record or accept one.
- `restoreClientCredentials` never grants: the record must open with the options' secret (so a
  planted or changed record, or a wrong secret, is "no session"), be a `b64token` with matching key
  halves and have between 30 s (the engine's margin) and 24 h left by `clock`. Then discovery, seed
  the engine's token cache and upgrade once while the key factory refuses to make a key. No usable
  session is `null`; bad records are deleted; a failed discovery keeps the record. Identity and
  boundary come only from the options. Do not add a login fallback or call it from
  `PodAuth.restore()`.
- The engine cache is the single writer: its `setItem` persists every new token (including
  automatic renewal), `removeItem` deletes a rejected or expired one, `clear` (logout) deletes the
  record inside the fence supersession. Store calls are bounded by a 5 s timeout but reach the
  store strictly in the order issued, abandoned ones included, so a late write can never land
  after a later removal (do not replace that queue with plain races). Failures never
  break login or fetch (`onSessionStoreError`); a failed read rejects restore and a failed removal
  rejects `logout()` after cleanup, with the store's own error. Never put token or key text in an
  error.
- Tell users what the README tells them: `logout()` deletes the record but cannot revoke the
  token; a store writer can delete or replay an earlier record, not plant one; the secret must be
  high-entropy because a record allows offline guessing (under 16 characters nothing is sealed or
  opened); backups matter until expiry.
- Keep record creation (including sealing or signing) inside the queue. Both restore factories
  accept `signal`. Prevent publication after abort even if a store ignores cancellation.
- `fileSessionStore` needs a private directory. Reject linked, foreign-owned and group/world-writable
  POSIX parents, including writable sticky ones. Use a 0600 single-link file and 0700 created
  parents. Re-read and atomically replace under a populated lock directory. Never evict by age.
  Never probe a PID across hosts or namespaces. Linux needs procfs for the boot ID, namespace
  and process start ticks. Require stable host identity across boots. Use atomic directory rename
  and non-recursive removal, retry busy releases and wait 3 seconds for unverifiable owners.
  Windows rename may report EPERM or EACCES on contention. Readers take no lock.
- Foreign locks after container restarts and `breakForeignLock`: see [session store details](references/session-stores.md).
- `forCid` opts into a 24-hour signed login with `sessionStore`. Bind document URL, key ID and
  expiry, and persist no private key or Bearer token. `restoreCid` verifies the live method,
  possession and signature, returns `null` for unusable records and never renews the marker.
  Invalid slots stay inert until the next login or logout. If logout removal fails, attempt an
  inert overwrite inside the same queue slot and report the original error. The caller supplies
  the boundary.

CID mode, also available through core `lws.subject.cid`, requires a caller-owned non-extractable
ES256 private key. Resolve without credentials/redirects, authorize the exact same-document
`JsonWebKey` authentication method and controller, and prove the supplied key matches before exposing
identity or releasing credentials. Missing, unresolved, unauthorized or mismatched keys fail closed;
never generate a key implicitly or fall back to OIDC. The caller owns provisioning and retention.

## Client Identifier Document

Run `node scripts/client-id.mjs <config.json> <public-directory>` from the workspace root. Use the
[README config recipe](./README.md#generate-the-suite-client-identifier-document): required HTTPS
`origin`, `name`, non-empty same-origin `redirectUris`, and `fedapp.sectors`; optional `logo`,
`fedapp.access`, `consumes`, `produces` and `declaresShape`. The generator embeds the federation
package's canonical mappings, fixes public-client scope/auth/DPoP metadata and fails on unknown or
unsafe config. Redirects remain exact; production generation has no HTTP exception or environment
fallback. HTTP federation IRIs identify terms, not HTTP transport endpoints.

Serve `<public-directory>/.well-known/solid-client-id.jsonld` at exactly the generated `client_id`,
with `application/ld+json`; include all permitted popup and full-page callbacks and keep the file fixed
per Vercel deploy. Hosting/route/header wiring belongs to the consuming app. This OAuth Client
Identifier Document does not provision the LWS agent CID's authentication key or replace `forCid`'s
document-resolution checks.

## Migrate the deprecated client packages

| Deprecated package | Current direction |
| --- | --- |
| `@jeswr/solid-dpop` | Suite sessions use pod-auth; agent grants use `pod-auth/node`; proof internals stay in the protocol engine |
| `@jeswr/solid-openid-client` | Move session ownership to pod-auth; use core UI hooks for user authorization and `/node` for agent factories |
| `@jeswr/solid-session-restore` | Use core `restore()`, `remembered()` and `logout()`; persistence is owned by pod-auth |
| `@jeswr/solid-auth-core` | Replace `createSolidAuth` with `createPodAuth`, and `/react` with `PodAuthProvider` / `usePodAuth` |

These are migration directions, not drop-in export aliases. In particular `/node` exports the two agent
factories, not the old `OidcSession`/`createSolidOidcClient` API or proof helpers. Do not publish legacy
credentials into `Identity` or reproduce provider logic to preserve an old signature. Leave deprecated
code, exports and mirror pins available for existing consumers; migrate apps in their own tasks.
`auth-solid`, server verifiers and `solid-webauthn-reauth` are outside these four deprecations.

## Validate changes

Before changing authentication policy, read SDK core ADR-001 D4 and ADR-004 in
`solid-suite-planning/specs/sdk-core/`, alongside the repository's `AGENTS.md`.
This package is security-critical: preserve 100% coverage thresholds and add behavioral/adversarial
tests for changes. Use `./testing` over the real engine for boundary exclusions, callback and hint
validation, cancellation, provider routing, cross-account/stale-operation fences, key rejection,
rotation, storage failures and logout/restore races. Never log tokens, authorization codes or keys.

Build reactive-authentication before pod-auth, then run `lint`, `build`, `typecheck`, `test` and the
root gate. Generator regressions live in `test/client-id.test.mjs` under `pnpm run test:root`, with
offline OIDC schema/JSON-LD checks. Declare development tools here too, at the root's versions.

## CSS self-registration

Read README's `./registration` contract and `src/registration.ts` before changing this surface.
`createRegistration({ accountApi, podHost?, podAuth, fetch?, allowInsecureLoopback? })` uses the
existing auth core, never another session. Null disables availability. Keep `methods` password-only.
Public index controls are account.create/password.login; scoped password.create/account.pod/account.webId
exist only after account creation. Follow only these controls, same-origin HTTPS, no URL credentials,
queries/fragments, cookies or redirects. Reuse guarded-fetch's refusal and bounded document reads.
Capture a pristine protocol transport; never send account requests through PodAuth.fetch.

Keep local username validation before any network, and HEAD's exact 404 available / 2xx taken /
401,403 unknown / error split. Never report 401/403 as taken: CSS denies missing children too.
A 400 from password enrollment is `email-taken` (or `username-taken` for a derived login ID), never
`weak-password`; that code is only for the local pre-network policy check. Keep the order
account → password → pod: CSS 7 rejects pod creation on an account without a login method.
The password ID is the person's `email`, else `<username>@registration.invalid`; expose it as public
loginId, and never pretend the derived one is a recovery email. Do not retain passwords/account tokens or raw error causes.
Snapshot inputs before awaits. Report account/password/pod/webid/profile/sign-in with frozen prior
progress, and preserve confirmed results in every typed RegistrationError. Whole-flow retries are
not idempotent; never hide partial creation or retain credential-bearing recovery state.

CSS links a freshly created WebID automatically. Verify the link; POST the advertised WebID control
only when absent. Request linkStorage on pod creation. For the protected profile, establish OIDC with
the existing auth.login, require the exact new WebID/issuer, then write only its profile through
auth.fetch. Build names with wrapper/n3, preserving server assertions; the final login returns the
established Identity. Keep passwords/account tokens outside OIDC/UI hooks and persistent storage.

Keep new files at 100% coverage; exercise the real protocol engine as well as fake account APIs.
`tools/storage-conformance/integration/registration.test.ts` is the real CSS 7.2.0 lane; run with
`pnpm --filter @jeswr/storage-conformance run test:registration` after dependency-first builds.
No socket/CI skip switches: integration lives separately from the offline gate per ADR-009.
