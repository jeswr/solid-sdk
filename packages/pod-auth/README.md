<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Claude Opus 5.5 -->
<!-- AUTHORED-BY Claude Sonnet 5.5 -->
<!-- AUTHORED-BY Claude Fable 5.2 -->
<!-- AUTHORED-BY GPT-6.3-Astra (OpenAI Codex) -->

# @jeswr/pod-auth

> **Experimental — AI-agent-generated.** Authentication and session lifecycle; private pending conformance.

Suite policy over `@jeswr/reactive-authentication`, following SDK core ADR-004 D2/D3/D5.
Requires Node.js >=24.5 for the protocol engine, or a browser with WebCrypto and IndexedDB.

```ts
import { createPodAuth } from '@jeswr/pod-auth';

const auth = createPodAuth({
  clientId: 'https://app.example/.well-known/solid-client-id.jsonld',
  redirectUri: 'https://app.example/auth/callback.html',
  boundary: { roots: ['https://pod.example/alice/'] },
  ui: {
    getWebId: async () => shell.askWebId(),
    chooseIssuer: async issuers => shell.chooseIssuer(issuers),
    getCode: async (authorizationUrl, signal) => shell.authorize(authorizationUrl, signal),
  },
});

const unsubscribe = auth.on('login', event => shell.showIdentity(event.identity));
await auth.login({ webId: 'https://id.example/alice#me' });
const response = await auth.fetch('https://pod.example/alice/private');
const identity = await auth.identity(); // claims only; no network, refresh, UI or token material
unsubscribe();
```

`ui.getCode` returns the complete callback URL, including its `state`, `code` and `iss` parameters.
The UI hook owns popup/redirect cleanup and must honor its abort signal. Its third argument, an
`AuthorizationRequestContext`, says what the authorization is for, so a host can bind or check its
sign-in window per account rather than only per attempt: `issuer` is the issuer whose authorization
endpoint the URL is, as its metadata names it (null when two issuers advertise the same endpoint);
`webId` is the WebID the account was selected with (the hint or `ui.getWebId` answer during
`login()`, otherwise the signed-in or restored account's selection; null for an issuer-only
selection or before any account is selected; a reactive or LWS authorization names the selection of
its own upgrade, matched by issuer, and null when upgrades for different WebIDs run at once for the
same issuer, since the URL alone cannot tell them apart); `sessionScope` is the core's `sessionScope` (each
account manager account has its own) or null. It is context, not proof: the engine still validates
the callback's `state` and `iss`. Hooks that ignore it keep working. To let the user cancel a
sign-in, pass `auth.login(hint, { signal })`: on abort the popup's signal and the attempt's requests
abort, and the call rejects once the attempt has wound down, with stored sessions left alone. If a
grant had already arrived when the abort was seen, pod-auth discards it with a full `logout()` first. Protocol validation, PKCE,
DPoP proofs, refresh machinery and discovery stay in the protocol engine. A missing issuer chooser
throws `AmbiguousIssuerError` when a profile lists several issuers; a chooser must return a listed URL.
Explicit WebID and issuer hints must agree with the profile and the authenticated identity. An
authenticated identity that disagrees is rejected, and only that attempt's new grant is discarded,
restoring any grant it displaced for the same context; other contexts' grants, the owner record and
the pointer stay as they were, and nothing is revoked or superseded.
Concurrent logins with the same hint share one promise; different hints reject while login is pending.
Call `logout()` before switching accounts on the same instance.

Pass `expectRemembered` with the `remembered()` result a decision to sign in was based on. Login then
rejects with `OwnershipChangedError` before authorization if the pointer differs. Under the namespace
mutation lock, immediately before the attempt publishes a new grant owner and again before it writes
the pointer, pod-auth checks that the pointer and the stored grant owner are unchanged since the
attempt began. If another tab signed in meanwhile, the attempt discards only its own new grant and
rejects with `OwnershipChangedError`. A pointer another tab already wrote for this attempt's own
renewed grant (same WebID, issuer and context) is not a conflict, and nor is a pointer write by
another upgrade in the same instance. `reauthorize: true` (WebID hints only) authorizes
interactively without redeeming the stored refresh credential of its own login context; other
contexts still refresh, and logout or retirement during the attempt still revokes it. Use it when a grant
persistently fails refresh with an error other than `invalid_grant`, such as `invalid_client`, which
restore and a plain login retry without reaching authorization. It rejects with
`OwnershipChangedError` if the pointer or stored owner names another account. The new grant replaces
the old one for that context. Web grants stay catalogued for logout, even on an access-only
replacement. With `refreshTokens`, replacement of a stored grant requires a refresh token and
retires the previous grant after publication (see below). A rejected attempt restores the previous
owner only while the stored owner is still that attempt's grant. Rejected attempts discard their new grants
locally without revoking them.
Outside a login attempt, an identity mismatch (a later upgrade authenticates someone else, or a
restore's engine identity contradicts the pointer) signs out as `logout()` does: every catalogued grant
is revoked before all grants, the owner and the pointer are cleared.
Ownership-guarded attempts are never shared with concurrent logins.

For an issuer-only Solid login, the returned WebID must list that issuer as `solid:oidcIssuer`.
The protocol engine enforces this binding with `verifyWebId: true` before storing a session or reporting
an identity. An unlisted issuer rejects `login()` with `IssuerNotAuthorizedError`, re-exported from
pod-auth with `webId` and `issuer` fields. Profile fetch and parse failures keep their existing errors.
Issuer-only login reads the profile once; WebID hints retain profile discovery and claim-equality checks.

`login()` also rejects with `ProviderNotIdentifiedError` when the provider's answer does not name that provider
(`reason: "missing"`) or names another (`"different"`), and with `UnboundTokenError` when the access token is not
bound to this client's DPoP key. Both are re-exported from pod-auth. Their messages tell the person what to do.

`auth.fetch` is the manager's unbound fetch function. Global fetch is preserved and captured for all
protocol requests. Providers are ordered Solid-OIDC, UMA, then LWS; UMA and the default LWS ID-token
source share the Solid session and its fence. LWS-specific Bearer challenges bypass the broad Solid
matcher. Credentials only attach within static roots or automatically verified storage roots.
Set `boundary.automatic: false` for a static-only boundary. `boundary.eligible` restricts both static
and discovered roots. Public and excluded resources never prompt; unverified 401s remain 401s.
`boundary.storageEndpoints` (absolute paths such as `"/account/domains"` or `"/.notifications/"`)
extends each verified profile storage to those server APIs on the same origin; they reuse the
storage's grant and are not reported in `Identity.storages`. A path ending in `/` covers its
descendants; any other path matches exactly. A path that is itself a verified storage or a static
root stays a storage with its own grant.

`auth.fetchFor({ webId, issuer }, { extraResourceOrigins: ['https://relay.example'] })`
returns an account-bound fetch for explicitly trusted resource servers such as the mobile push
relay. Configure these origins in the application build; never take them from a pod document or
challenge. Each must be a canonical HTTPS origin, without a trailing slash, credentials, path,
query, fragment or wildcard host. The account must already be signed in. The OIDC issuer's own
server and the server of every endpoint it advertises (`*_endpoint`, `*_uri` and every
value of `mtls_endpoint_aliases` (RFC 8705), compared by scheme,
host without a DNS trailing dot, and port) are refused as extra resources, whatever the path. A
401 from an extra origin does not emit the application `challenge` event. The selector may also
carry the session's `subject`, which must then match; give it when `webId` is null. Extra
resources reuse its existing
Solid-OIDC access token, DPoP key and refresh rotation, refuse redirects and omit cookies; they
never start sign-in or perform LWS/UMA exchange. No tokens are returned to the application.
Ordinary pod URLs retain their usual provider routing, but non-interactively, as
`nonInteractiveFetch` does: a storage context without a session returns its challenged 401
instead of opening `ui.getWebId`, `ui.chooseIssuer` or `ui.getCode`. The extra origins do not change
`auth.fetch`, storage discovery or `Identity.storages`. A scoped handle becomes unusable after
logout, including another tab's logout, even if the same account signs in again. Obtain a new
handle after restore/login. Omitting the options retains the normal boundary with the same
account pinning. Only a current human Solid-OIDC session can add extra origins. LWS sessions
(including those with an underlying Solid grant), CID and client-credentials agents reject them.
An existing extra-origin handle also fails if the session changes to LWS; LWS-only relay
authentication waits for MOB-P2g (P2-PUSH-RELAY §3 P2).

`auth.fetch` and account-bound `auth.fetchFor` buffer request bodies so they can replay them after
a 401. `maxReplayBodyBytes`
(default 16 MiB, `16 * 1024 * 1024`) caps that buffer: a larger body rejects with the re-exported
`ReplayBodyTooLargeError` (a `ReactiveAuthenticationError` with a `maxBytes` field) before the
request is sent. A streamed body, including one of unknown length, is cancelled as soon as more than
the limit has been read, so it is never held in memory whole; only bodies that are already in memory
(strings, `ArrayBuffer`s, `FormData`) are copied up to the limit. A `Blob` or `File` passed as the
body is replayed as it is, without buffering or limit, so pass uploads as a `File` rather than
raising the limit. Node agents keep the default.

### Credentials on the first attempt

By default every request goes out unauthenticated and is repeated with credentials after a 401. A
publicly readable resource never answers 401, so its owner is answered as a visitor. Community Solid
Server makes every pod root publicly readable, and its `WAC-Allow` then tells the owner they cannot
write. `createPodAuth({ ..., preemptive: true })` (and the account manager, which passes it on) sends
the credentials straight away to the account's own Solid-OIDC storage, which also saves a round trip
per request. The set of URLs that can receive credentials does not change: resource grants, extra
origins and other hosts still wait for their challenge. The storage's protocol is not known before its
first challenge, so a storage that turns out to use UMA or LWS sees the DPoP-bound Solid-OIDC token on
that first request, then answers with the challenge its own provider handles. Pre-emptive attempts use cached
credentials and refresh grants only. When there is no usable session, when the storage answers 401, or
when it redirects a GET or HEAD, the request runs again unauthenticated and follows the usual rules, so
public resources still never prompt. The `challenge` event is not emitted for an attempt that succeeds.

### Background reads that must never sign in

`auth.nonInteractiveFetch` is `auth.fetch` for code the user did not just ask to run, such as a
gallery thumbnail loader or a prefetch. It never opens `ui.getWebId`, `ui.chooseIssuer` or
`ui.getCode` (not even a `prompt=none` request): where `auth.fetch` would start a sign-in, it
resolves with the server's 401 response instead, the same answer an unauthenticated read gets.
Cached access tokens, refresh grants and UMA/LWS exchanges from the existing session still run. A
transient refresh failure rejects as it does for `auth.fetch`. A host `fetch` refusal of
its UMA/LWS discovery rejects with `InjectedFetchError`, as for `auth.fetch`; it does not resolve with a
401. It needs an account selected by
`login()` or `restore()`; before that, every challenged read is a 401. A storage the account has not
authorized yet (a new credential context) also answers 401, where `auth.fetch` would authorize it.
The `challenge` event still fires. A concurrent `login()` does not change the account a running
non-interactive upgrade uses, so the upgrade never joins that login's picker.

It fails safe, so some reads answer 401 where `auth.fetch` would have succeeded without asking the
user. After `login({ webId })` (not `restore()`, which remembers the issuer) the issuer is known only
from this core's per-context issuer cache. When that cache has no entry for the request's credential
context, it answers 401 even if the WebID lists a single issuer. This happens for another storage
root, without `storage.caches` (a fresh in-memory cache), or when the cached authorization server
metadata meant the issuer was never looked up. Treat a 401 as "not available without the user", not
as "not authorized".

```ts
const { storage } = await createPodClient({ fetch: auth.nonInteractiveFetch, storage: root });
const response = await auth.nonInteractiveFetch(thumbnailUrl);
if (response.status === 401) showPlaceholder(); // signing in stays a user action
```

The choice is per call site: pass `auth.fetch` or `auth.nonInteractiveFetch`, both unbound and
`typeof fetch`, so either composes with the SDK packages. Agent cores (`./node`) never interact;
their `nonInteractiveFetch` is their `fetch`. Breaking change for implementers: `PodAuth` now
requires `nonInteractiveFetch`; test fakes must add it.

Credential roots come exclusively from `boundary.roots` (including explicit application/user grants)
or the authenticated WebID profile's `pim:storage` statements about that exact WebID. Automatic roots
load during `login()` and `restore()`; call one before fetching when no static roots are configured.
Without a WebID, configure roots explicitly. Neither the WebID document's origin nor the OIDC issuer's
origin is implicitly a resource grant. Profile-linked non-container storage identifiers may resolve to
LWS descriptions (`id`, `Storage`, `StorageRoot.serviceEndpoint`) or Solid descriptions (`pim:Storage`).
An advertised root must be a container on the storage identifier's origin and confirm itself through
an unauthenticated, non-redirected HEAD: exactly one LWS storage Link back to that identifier, or a
Solid `pim:Storage` type Link on a root that contains the identifier or names it as its only
`solid:storageDescription`. This includes roots above the identifier; an unconfirmed broader or sibling
same-origin root grants nothing. At most eight same-origin roots are probed per identifier. Invalid,
foreign-origin and non-container roots are silently dropped.
Description requests omit credentials and reject redirects. Profile redirects locate the public
document; assertions must still name the original WebID. Invalid assertions grant nothing.

When the profile has no `pim:storage` statement about the WebID at all (Community Solid Server 7
default profiles have none), the server that served the WebID document may declare the storage that
holds it. Only one container can be learned this way, and only one that holds the WebID document on
the WebID's own origin. Every request omits credentials and redirects are not followed. Learning
nothing is always the fallback: server evidence can narrow a root, never widen one.

Nothing is learned (`profile-redirected`) if the profile fetch was redirected at all, same-origin
included (every hop is counted, and a redirect the browser hid counts as one). Nothing is learned
(`storage-unconfirmed`) if the profile response does not describe the WebID document itself, or
carries more than one `solid:storageDescription` link, or a cross-origin one. If the document's
response carries exactly one same-origin
`Link: <…>; rel="http://www.w3.org/ns/solid/terms#storageDescription"`, that description is read
first. Its `pim:Storage` subjects that hold the document are the server's claims. A description that
cannot be read (network error, 5xx or 429: reason `discovery-failed`; 404, redirect or unparseable:
`storage-unconfirmed`) or that claims no container holding the document learns nothing; discovery
never falls back from a failed description to the walk below. A description `GET` or ancestor `HEAD`
refused by a host-supplied `fetch` is neither: it fails discovery with `InjectedFetchError` and the WebID
is not marked learned (see "Gating pod-auth's own requests" below).

Then the document's ancestor containers (at most ten) are probed by HEAD, nearest first, and the
first decisive answer ends the walk. While no container has been passed:

- A container whose HEAD (2xx, 401 or 403) carries `Link: <http://www.w3.org/ns/pim/space#Storage>; rel="type"`
  is the storage (`storage-description` if the description claimed it, else `storage-type`). A
  self-identified container naming a different storage description contradicts the description.
- A claimed container answering 401/403 without a type Link (a private pod root holding the
  document directly) is the storage. A claimed container that is readable but does not
  self-identify contradicts the description, and nothing is learned even if a broader container is
  also claimed.
- A readable, unclaimed container that does not self-identify is passed.
- A 401/403 unclaimed container might itself be the storage (CSS sends no type Link on 401). Only the
  document's own container (CSS profile containers are private) is passed, never the origin root.
  Any other such container ends the walk with nothing learned.
- Anything else (404, redirect, 5xx, 429, network failure) ends the walk with nothing learned.
- The origin root is never learned, even when the WebID document sits directly in it: an
  origin-root storage is a shared server storage, not one user's. The exception is a pod with a
  hostname of its own (below).

Once any container has been passed, the walk may already be above the user's own storage: a private
pod root and a broader server storage look the same from outside. Past that point only a nested pod
under a server storage is accepted (`storage-type`): a container that self-identifies on a 2xx
response, is not itself claimed, is not the origin root, and lies strictly inside a container the
description does claim. CSS's own `default.json` claims the origin root `/` in `/.well-known/solid`
while each public pod root self-identifies, so Alice (`/alice/profile/card`, private `/alice/profile/`)
learns `/alice/`, never `/`; the same holds behind a path prefix (`-b https://host/solid/` gives
`/solid/alice/`). Everything else past a passed container learns nothing (`no-storage-declared`):
any claimed container (typed or 401; e.g. `/solid/` when the WebID document sits in a private pod
root `/solid/alice/card`), any typed origin root, any typed container answering 401/403, and any
typed container when the profile advertises no description. The exception is
a CSS configuration that claims each pod root itself (pod-location storage descriptions, such as
`file.json`): its new pods keep the WebID document at `<pod>/profile/card`, in `/profile/` (private
by default), and a claimed root in exactly that position is learned (`storage-description`, typed or 401) when it is the
only claimed container holding the document and its description is served from inside it. The passed
container is then the pod's profile folder. A WebID document made by hand at `/profile/card` directly under
a shared server storage at a path prefix (`/solid/profile/card` under a claimed `/solid/`) would be misread
this way, and credentials could then go to that whole storage on the same origin; CSS does not make such
WebIDs. Any other document path under a claimed root still learns nothing: those users add
`pim:storage` to their profile, or the app configures `boundary.roots`.

A server that gives every pod a hostname of its own (CSS `subdomain.json`) describes itself on the
hostname directly above: `https://alice.pod.example/profile/card` links the description at
`https://pod.example/.well-known/solid`. That document says nothing about Alice's pod and is not
read. The link shows that her origin holds one pod, so the origin root is learned (`storage-type`)
when the WebID document is exactly `<origin>/profile/card`, the root self-identifies on a 2xx
response with the same description link, and nothing nearer self-identifies. A description on any
other origin (a sibling, two levels up, another port or scheme) still learns nothing.

Nothing is learned if the profile lists any `pim:storage` (even only ineligible ones), or if
`boundary.automatic` is `false`. It never reaches another origin, a sibling or a descendant of the
document's container, and every candidate holds the WebID document. The server that serves the
WebID document could already add `pim:storage` to it, but the claimed root comes from server
configuration, which can nest storages (CSS `default.json` does): hence the nearest-storage,
stop-at-unreadable and no-claim-past-a-passed-container rules, the last with the one exception above. `Identity.storageDiscovery` reports where the automatic roots came from:
`{ source: "profile" }`, `{ source: "storage-description" | "storage-type", root }`, or
`{ source: "none", reason }` with `reason` one of `"no-storage-declared"`, `"profile-redirected"`,
`"storage-unconfirmed"`, `"discovery-failed"` (transient; the next login or restore tries again) or
`"storage-ineligible"` (declared storages failed the scheme or `boundary.eligible` policy; such a
value also has `declaredBy: "profile" | "server"`). It is absent without a WebID or with
`automatic: false`. `source: "none"` means no automatic root: requests outside configured
`boundary.roots` go out anonymous, so a private pod looks unreadable. Tell the user to add
`pim:storage` to their profile, or configure `boundary.roots`.

Apart from that login-time WebID-document fallback, a target's `Link` headers, `pim:Storage` type,
ancestor responses, storage description, or `WWW-Authenticate` challenge never adds a credential root. UMA authorization servers must be on the
requested storage's origin or an explicitly configured root's origin (`boundary.roots`); a storage
learned from the WebID never authorizes its AS for another storage. UMA RPTs
are cached per storage and account selection, including after `restore()` reuses one OIDC session
across storages. LWS authorization servers and exchange endpoints must use an already granted storage
origin or an explicitly configured AS origin; configure such an AS using `boundary.roots`.
LWS realms must fit a grant, or identify a description whose root
contains the resource within that grant. A challenge cannot expand the token audience beyond it.
These checks apply to both OIDC ID-token and CID subject-token exchanges. An untrusted target receives
no SDK Authorization header, token-bound DPoP proof, UMA claim token, or LWS subject token.

Credentialed fetch attempts use manual redirects. Each visible hop rechecks the same boundary and
creates credentials only for an authorized destination; foreign hops receive no SDK credentials.
Browser `opaqueredirect` responses remain opaque. Exchange requests reject redirects. Logout and
session supersession clear automatic roots and fence pending profile discovery; restore reloads roots
from the profile rather than trusting remembered resource URLs or cached response hints.

Client Identifier Documents require HTTPS. `{ dynamicRegistration: true }` is permitted only with a
loopback callback outside production. Plain HTTP additionally requires `allowInsecureLoopback: true`;
it is checked on every protocol hop and never authorizes non-loopback HTTP. Browser callback origins
must match the current application origin. Loopback includes localhost, 127.0.0.0/8 and ::1.

Native apps explicitly set `nativeRedirect: true` and a callback such as
`redirectUri: "org.jeswr.suite:/oauth/callback"`. This requires a lowercase reverse-domain private-use
scheme, an absolute path, and no authority, credentials, query, fragment or URL normalization. Supply
an HTTPS Client ID Document URL with `application_type: "native"` and the exact callback registered.
Dynamic registration, `allowInsecureLoopback: true` and HTTP(S) callbacks are forbidden in this mode.
Only the native callback bypasses the application-origin check; protocol and resource transport
policies still apply. The scheme URI is preserved in authorization and token requests. Login without
known storage roots uses an unfetched synthetic HTTPS URL on the client document's origin as its
session context; neither that URL nor the callback grants resource access. `ui.getCode` still returns
the complete callback URL with `code`, `state` and `iss` and honors cancellation.

## Gating pod-auth's own requests (`fetch`) for desktop webviews

A host that allow-lists origins (a Tauri/Electron webview with a strict Content-Security-Policy whose
`connect-src` grows only through a native approval dialog) can pass `fetch`. Pod-auth then sends its own
**unauthenticated reads** through it. Always call it with a single `Request`; `(request) => gate(request)`
is the whole contract, and it MUST forward that request unchanged (method, `redirect`, `credentials`,
`signal`). Pod-auth hands over `credentials: "omit"` itself, so no ambient cookies or HTTP auth are part of
these reads.

**Exactly which requests reach it.** Body-less `GET`/`HEAD` requests with no `Authorization`, `DPoP`,
`Proxy-Authorization` or `Cookie` header (a `GET`/`HEAD` cannot carry a body, so classification never reads
`Request.body`; anything that is not `GET`/`HEAD` takes the default transport, which is the safe direction):

- issuer discovery: the WebID profile read to list `solid:oidcIssuer`, OIDC/OAuth authorization-server
  metadata, and UMA/LWS/RFC 9728 metadata discovered from a challenge;
- the Client Identifier Document;
- the WebID profile read by the engine's `verifyWebId` issuer check, and by the credential boundary's storage
  discovery (storage descriptions and their confirming `HEAD`s).

No JWKS is read on this path. **It never receives** the code exchange (`POST`: authorization code, PKCE
verifier, DPoP proof), refresh grants, dynamic registration or revocation (`POST`s), anything made through
`auth.fetch` or `auth.fetchFor` (access tokens, DPoP proofs, 401 retries, resource reads), or the authorization request, which
goes through `ui.getCode`. Those keep the global non-reactive transport as before, so a supplied fetch
observes nothing it could not observe before. Without the option nothing changes. The option is rejected
with a CID agent subject; Node agents (`forCid`, `forClientCredentials`) keep their own `fetch` policy.

**The gate is not an enforcement point for everything pod-auth contacts.** Token, registration and
revocation endpoints named by issuer metadata, pod origins used by `auth.fetch` or `auth.fetchFor` (a container storage is
never offered to the gate), and the browser's own redirect hops are not routed through it. Under a strict
CSP those fail with an untyped `TypeError` and the host is never asked. In a browser a manual redirect is
re-issued by pod-auth with `redirect: "follow"` through the gate, which sees only the first URL.

**What pod-auth still guards around the function.** The HTTPS/loopback check runs before the function is
chosen and on every hop. Whatever the function returns must be a `Response`
(`InvalidInjectedResponseError` otherwise), must not be the product of a redirect when the request did not
ask to follow (`redirected: true`, or a `url` other than the request's, is rejected with
`InvalidInjectedResponseError`), and is read under a 1 MiB cap (`MAX_SUPPLIED_BYTES`; larger documents are
rejected the same way). For a request that did not ask to follow, the `Response` must carry its final `url`:
an empty `url` is rejected as unverifiable, because nothing then rules out a redirect. Return the platform
`fetch` `Response` (which sets `url`); a host that rebuilds the response from IPC or a native HTTP client
(`new Response(body, init)`) must restore `url` and `redirected` itself, or every non-follow read fails.
The cap counts body bytes actually read: a `HEAD`'s `Content-Length`, which describes the `GET`
representation, is never held against it. The cap applies only on this path. The 256 KiB cap and 8 s deadline on the WebID
profile read are the engine's own and apply to both transports; no other read has a deadline. The
engine's 8 s deadline includes time spent inside your function, so refuse promptly and prompt the user out
of band: a late approval is cut off by the engine's `TimeoutError`, and a late refusal is still reported as
`InjectedFetchError` (only the attempt's own abort reason passes through unwrapped).

**Errors.** When the function rejects, the call rejects with `InjectedFetchError`: a fixed, URL-free
message whose `cause` is your function's own error, unchanged (`error.cause instanceof OriginNotApproved`).
A refused storage description, confirming `HEAD` or server-declared discovery request (the profile's
`solid:storageDescription` or an ancestor `HEAD`) during login fails the login the same way and the WebID
is not marked learned, so the next `login()`/`restore()` on the same instance retries discovery. The typed
refusal can surface from `login()`, `restore()` and `auth.fetch`/`auth.fetchFor`. A refused LWS/UMA/RFC 9728
discovery during a challenge rejects the resource request with `InjectedFetchError` itself. A refresh whose
response carries an ID token re-reads the WebID through the gate too; on that path, or anywhere else the
engine may wrap the error, find the refusal in the cause chain with `injectedFetchFailure(error)`. `createAccountManager().restoreAll()`
emits `on("refused", ({ webId, error }) => ...)` and leaves the account remembered; `PodAuthProvider`
reports it through `usePodAuth().error` and stays unauthenticated.

**`restore()`.** A refusal is never the reason a session is dropped: the call rejects, the pointer and
refresh grant stay, and approving the origin then calling `restore()` again completes with no second trip to
the identity provider. If the session is dropped for another reason (a dead grant, `invalid_grant`), that
outcome is reported as before: `null`, even if a later step was also refused. A genuine verification failure
(the profile was fetched and does not list the issuer) behaves exactly as without the option. The engine
re-verifies the WebID on refresh only when the refresh response contains an ID token; otherwise the one
WebID read on restore is the boundary's storage discovery (none with `boundary.automatic: false`).

```ts
const auth = createPodAuth({
  /* ... */
  fetch: (request) => originGate.fetch(request as Request), // throws OriginNotApproved when unapproved
});
```

**Desktop pattern.** A window rebuild after approving an origin loses in-memory state, so approve before the
user authenticates when you can:

- **WebID-hinted login.** `login({ webId })` reads the WebID profile before the authorization request, so a
  refusal arrives before the user visits the identity provider. Approve the WebID origin, rebuild, and call
  `login({ webId })` again: no authorization has been spent.
- **Issuer-only login.** The WebID is known only from the ID token, and the engine verifies it before the
  session is stored. A refusal there fails the login after the user authenticated, with nothing persisted;
  approve the origin and retry, which costs a second trip to the identity provider. A refusal during storage
  discovery comes after the engine stored the grant but before a pointer exists; pod-auth discards that
  attempt's new grant (restoring anything it displaced), so nothing is left behind: approve and log in again.

**Remote servers can drive your prompt.** Redirects, WebID profiles (storage descriptions) and resource
challenges name origins of their server's choosing, and each one can become an `InjectedFetchError` and so
an "approve this origin?" dialog. No credential is involved, but it is a prompt-fatigue and social-
engineering vector: show the origin and why it was requested, rate-limit prompts per attempt, and never
auto-approve on retry.

Possible follow-up (not implemented; needs maintainer sign-off): deferring the engine's WebID verification
so the session could be stored first and verified on `restore()` would remove the issuer-only second trip. It
would change a security-critical check in `@jeswr/reactive-authentication`.

## Provider directory and sign-in addresses

`@jeswr/pod-auth/directory` exports the deeply frozen `KNOWN_PROVIDERS`, `SolidProvider` metadata,
`providersFromConfig` for comma-separated HTTPS provider URLs, `classifyLoginInput` for immediate URL
validation, and `resolveLoginTarget` to check a WebID or provider address. Pass a pristine public fetch
as `publicFetch`, captured before any authentication wrapper; never pass `auth.fetch`.

```ts
import { resolveLoginTarget } from '@jeswr/pod-auth/directory';
const target = await resolveLoginTarget(address, { fetch: publicFetch });
const hint = target.kind === 'webid'
  ? { webId: target.webId }
  : { issuer: target.issuer };
await auth.login(hint);
```

Resolution tries both interpretations, requires discovery to name the supplied issuer, honors an
optional abort signal, and caps each response at 1 MiB. Invalid URLs throw `InvalidLoginAddressError`
(a `TypeError`); an address answering as neither kind throws `NotALoginAddressError`. HTTP is allowed
only on loopback with `allowInsecureLoopback: true`. The directory has no auth state or DOM dependency.

`createRecentProvidersStore(storage)` remembers at most five public HTTPS issuer addresses, most
recent first. It tolerates corrupt or unavailable storage and stores no credentials. Default providers
use monograms; `label` and `iconUrl` are optional host configuration. Re-verify the provider directory
and sign-up links live before release.

## Self-registration (`./registration`, SDK-APP-05)

```ts
import { createRegistration, RegistrationError } from '@jeswr/pod-auth/registration';

const registration = createRegistration({
  accountApi: 'https://provider.example/.account/', // null disables registration
  podAuth: auth, // the application's existing core; owns OIDC UI and the resulting session
  // podHost: 'https://pods.example/', // defaults to the CSS issuer above the account index
});

if (await registration.available()) {
  const { pod, webId } = registration.previewUrls('alice');
  const availability = await registration.checkUsername('alice', { signal });
  const identity = await registration.register(
    { username: 'alice', displayName: 'Alice', password },
    { signal, onStep: (step, created) => renderProgress(step, created) },
  );
  await auth.fetch(pod); // Identity contains public claims; fetch belongs to PodAuth.
}
```

`available({ signal? })` GETs the CSS v7 JSON index and requires public `account.create` and
`password.login` controls. Scoped password/pod/WebID controls are checked after account creation,
when CSS can advertise them. Missing controls return false; transport/HTTP/parse failures reject.
`methods` is frozen `['password']`; passkeys are not implemented or inferred.

Usernames are 3–30 lowercase ASCII letters, digits or hyphens. Invalid names return `invalid`
without network; HEAD on the predicted pod gives `available` for 404, `taken` for 2xx, and
`unknown` for 401/403 (CSS also denies missing children of a non-public root, so a denial does
not prove the name is used). `register` proceeds on `unknown`. A name registered before then
fails at password enrollment, because its derived login ID exists: CSS answers 400 and `register`
reports `username-taken` at step `password` (`weak-password` comes only from the local policy
check, before any request). CSS 7 needs a login method before pod creation and removes the
login-less account this leaves after 30 minutes. If only the pod name is taken, CSS's 400
pod-name conflict becomes `username-taken` unless a re-probe sees 404 (and nothing answers at the
pod's own hostname, below).
Other statuses, redirects and network failures throw. `previewUrls` is pure and returns
`{ pod: '<podHost>/<name>/', webId: '<pod>profile/card#me' }`; invalid names throw.
The server decides where the pod goes: `register` accepts the previewed address or the same name as a
hostname (`https://<name>.<podHost host>/`, CSS `subdomain.json`) and refuses any other.

CSS requires an email-shaped password login ID. Pass the person's own address as `email`: it is what
they sign in with at the provider and where the provider can send a password reset. It goes only to
the provider's password controls, and `created.loginId` in progress and errors repeats it. One that
is not a single address fails with `invalid-email` before any request. One that already has an
account there fails with `email-taken`, except when the same password opens that account and it has
no pod: an earlier attempt then stopped half way, and calling `register` again, with another
username if need be, goes on from there. Without `email` the login ID is
`<username>@registration.invalid`, a reserved identifier that receives no mail. Show `loginId` when
the user needs to sign in through CSS's password form. The address is not verified here.
Passwords require at least eight characters and no leading/trailing whitespace (CSS trims them).
Display names must be nonblank and exclude control characters other than tab/newline/CR.

`register` reports `account`, `password`, `pod`, `webid`, `profile`, `sign-in` before each step.
It creates the account, adds and authenticates its password, creates the named pod with
`linkStorage: true`, and verifies CSS's automatically linked WebID (linking it if absent).
It then establishes OIDC via `auth.login({ issuer })`, verifies the exact new WebID/issuer,
and PATCHes only that WebID's profile document through `auth.fetch`. The names are built with
`@rdfjs/wrapper` and serialized by n3 into a SPARQL INSERT, preserving issuer/storage and other
profile statements. Finally `login({ issuer })` returns the established Identity without a
second authorization prompt. An unrelated existing identity fails before the profile write.

Only index controls supply account-operation URLs. They must be same-origin with `accountApi`,
HTTPS, and free of URL credentials, queries and fragments. Every request refuses redirects;
account requests use a captured pristine transport, `credentials: 'omit'`, and per-call
`CSS-Account-Token` authorization. Cookies are neither read nor stored. `fetch?` injects that
pristine transport; never supply `auth.fetch`. HTTP requires `allowInsecureLoopback: true` and
a loopback host outside production. Passwords/account tokens are never cached, logged, returned,
included in URLs/errors/causes, or retained by the client after the call. The resulting OIDC
session remains owned by PodAuth's normal credential lifecycle.

Failures throw `RegistrationError` with `code`, `step` and frozen `created` public progress.
Codes include `username-taken`, `weak-password`, `registration-closed`, `invalid-username`,
`invalid-display-name`, `unsafe-control`, `invalid-response`, `identity-mismatch`,
`registration-in-progress`, and `registration-failed` (including cancellation/network failures).
Progress records confirmed `account`, `password`, `podUrl`, `webId`, `profile`, `loginId`, and
`signInHint: { issuer }`. A successful account/password HTTP response remains recorded even
if its JSON is corrupt. Ambiguous transport failures can have server-side effects; do not
blindly retry the whole registration. Use progress to explain recovery/sign-in to the user.
Concurrent registrations on one client reject; no credential-bearing resume state is stored.

The shell adapter can map `webId` to `accountId`, retain `podUrl`/`signInHint`, and group these
steps into its existing pod/account-ID/sign-in UI. This change does not wire application flows.

The socket-based integration lane reuses in-process CSS 7.2.0 from storage-conformance:

```sh
pnpm exec turbo run build --filter=@jeswr/storage-conformance... --concurrency=2
pnpm --filter @jeswr/storage-conformance run test:registration
```

It exercises real password/OIDC consent, RDF names, and a private-pod read. It has no skip flag
and runs separately from the offline unit gate per ADR-009. Unit coverage for registration is 100%.

## Generate the suite Client Identifier Document

From the workspace root, generate the static document required by ADR-004 D7:

```sh
node scripts/client-id.mjs client-id.config.json path/to/public
```

The JSON config describes one HTTPS suite origin and every permitted popup or full-page callback:

```json
{
  "origin": "https://suite.example",
  "name": "Solid Suite",
  "logo": "https://suite.example/logo.svg",
  "redirectUris": [
    "https://suite.example/auth/callback.html",
    "https://suite.example/drive/auth/callback.html"
  ],
  "fedapp": {
    "sectors": ["https://jeswr.org/ns/sectors/scheduling#sector"],
    "access": ["http://www.w3.org/ns/auth/acl#Read"],
    "consumes": ["http://www.w3.org/2005/01/wf/flow#Task"],
    "produces": ["http://www.w3.org/2005/01/wf/flow#Task"],
    "declaresShape": ["https://suite.example/shapes#TaskShape"]
  }
}
```

`origin`, `name`, a non-empty `redirectUris`, and `fedapp.sectors` are required. `logo` and the other
federation arrays are optional. Federation values are absolute HTTP(S) IRIs; `access` accepts only
the canonical `http://www.w3.org/ns/auth/acl#Read`, `Write`, `Append`, or `Control` mode IRIs.
`consumes`/`produces` reference shapes or shared classes; `declaresShape` claims authorship of a SHACL
shape, so include it only when the app defines that shape. This generator supports flat app-level
declarations. It does not infer per-sector permissions.

The generator writes `path/to/public/.well-known/solid-client-id.jsonld`. It fixes the client ID to
the configured origin plus that path, requests `openid webid offline_access`, declares a public
client (`none`) and DPoP-bound access tokens, and embeds canonical federation mappings from
`packages/solid-federation-vocab/context.jsonld`. It never fetches contexts or reads environment
variables. Unknown fields, credentials in URLs, non-HTTPS deployment URLs, cross-origin callbacks,
fragments in callbacks, and URLs requiring silent normalization fail before any output is written.
Redirect URLs remain byte-for-byte intact; exact duplicates are removed in first-seen order.
HTTP federation IRIs are identifiers, not transport destinations.

Serve the generated resource at exactly `https://suite.example/.well-known/solid-client-id.jsonld`
with `Content-Type: application/ld+json`, and use that URL as pod-auth's `clientId`. Include the
artifact in each Vercel deploy; keep its contents fixed for that deploy. The script generates the
file only; the hosting application configures the route and headers. It does not change app builds
or publish a deployment.

## Multiple accounts (`./accounts`, SDK-APP-02)

```ts
import { createAccountManager, UnknownAccountError } from '@jeswr/pod-auth/accounts';

const manager = createAccountManager(options); // the same PodAuthOptions as createPodAuth
await manager.restoreAll();
await manager.add({ webId: aliceWebId }, { signal });
await manager.add({ webId: bobWebId });
await manager.switchTo(aliceWebId); // local storage only; no navigation or network
await manager.fetch(resource); // selects the active account when called
await manager.fetchFor(bobWebId)(bobResource); // stays bound to Bob
await manager.nonInteractiveFetch(thumbnail); // active account, never signs in
await manager.fetchFor(bobWebId, { interactive: false })(bobThumbnail); // Bob, never signs in
const stop = manager.on('expired', webId => showExpired(webId));
await manager.remove(bobWebId);
await manager.restore?.(carolWebId); // retry one account that missed restoreAll()
await manager.forget?.(daveWebId); // sign out a remembered account that never restored
stop();
manager.dispose(); // cancel work and release listeners; keep remembered sessions
```

`accounts()` and `active()` return synchronous, credential-free identity copies. `on('change',
handler)` reports completed add, remove, switch and restore operations. Unknown WebIDs throw
`UnknownAccountError` (`webId`); asynchronous actions reject with it. A failed or cancelled add
preserves the account list and active pointer. Repeating a WebID replaces only that account,
preserving its position. Additions can authorize concurrently, each with a fresh DPoP key and
credential boundary. Removal selects the first remaining account when the active account is removed.
`add()` and the anonymous adapter's `login()` reject `expectRemembered` and `reauthorize: true`
before authorization. Use a direct core for ownership-guarded login.

The sessions store holds a public list of WebIDs and opaque session scopes beside the active
WebID. These pointers never establish identity: `restoreAll()` asks each core to validate its own
refresh record and non-extractable key under the existing refresh lock. Accounts restore independently;
expired or temporarily unavailable accounts cannot prevent another from restoring. Transient failures
retain their pointers for retry. The persisted active account wins if it restores, otherwise the first
restored account wins. `restoreAll({ timeoutMs, onRestored, keepLive })` bounds each account's restore
(one that runs out stays remembered, like any failed request), reports each account as soon as it is
live instead of after the slowest, and can leave already live accounts untouched. An expiry event carries that account's WebID. `rememberedActive()` returns the
WebID the last completed `restoreAll()` found remembered as active before it reselected (null before
any restore, when no remembered entry was active, and after `dispose()`), so a caller can tell an
expiry of the account last in use from an expiry of an inactive one. It is a pointer, not a session.

`remembered()` lists every remembered pointer in catalogue order as `{ webId, live, active }`,
including accounts that did not restore (`live: false`). `restore(webId)` retries exactly one of
them without touching live accounts: it resolves the live account unchanged (no requests) when it is
already live under its remembered scope, null when its session still cannot be restored (with the
same `refused` and `expired` events as `restoreAll()`), and rejects with `UnknownAccountError` when no
pointer names the WebID. It never interacts, and the restored account becomes active only when none
is. `forget(webId)` signs out an account even when it never restored: a live account is removed as
`remove()` does; otherwise the pointer is dropped, then the session scope it named is revoked and purged
with a scoped logout. It reports a refused unlock and a failed revocation as `remove()` does.

With a `refreshTokens` store, `remove` and `forget` first read the tokens they have to revoke, so the
store can ask the person to unlock it. If they decline (the store's `refused(error)` says so), the call
rejects with `UnlockRefusedError` and nothing changed: the account, its pointer and its sign-in stay.

A sign-out (`remove` or `forget`) is stored before anything is revoked: one write drops the pointer and
records its scope as ended, `change` follows, and no later restore in any tab lists the account. If the tab
closes, or the cleanup fails, before the credentials are revoked and deleted, the next `restoreAll()`
finishes that in the background. When the provider does not confirm a revocation (no connection, a server
error, a timeout), the call rejects with `RevocationPendingError`: the account is signed out here and
cannot be restored, but its refresh token and key stay in the session store, listed only for revocation,
until a later `restoreAll()` or `finishSignOuts()` ends it. Call `finishSignOuts()` when the connection
comes back; it does nothing while `navigator.onLine` is false. When the person declined to unlock the
token, the error's `unlockRefused` is true and the same manager does not ask again: the manager of the next
start does. A provider that refuses the revocation for good (`invalid_client`, `invalid_grant`,
`unauthorized_client`, or `unsupported_token_type`, which it never revokes) ends the retries, and the
stored sign-in is deleted. The call then resolves, and `onError` receives a fixed error for each such
sign-in: tell the user that it may stay active at the provider until it expires. The manager's lock, shared by all tabs, covers only these writes to local storage:
token requests and revocations run outside it, so a provider that does not answer cannot delay another
account's sign-out. An account signed out while it is being restored stays signed out.

`rememberedActive`, `remembered`, `restore`, `forget` and `finishSignOuts` are optional
members of the `AccountManager` interface so that existing implementations stay valid;
`createAccountManager` provides them. `authFor(webId)` exposes its
actual core for adapters; `authFor(null)` supplies an anonymous adapter whose login calls `add()`.
WebID-less agent sessions are outside this manager's contract.

Each core uses a separate public `sessionScope` in its session/key/fence namespace. Calling
`logout({ scope: 'session' })` requires that option and revokes/purges only the selected scope,
including its stored key. Ordinary unscoped `logout()` retains its existing all-sessions behavior.
`logout({ scope: 'session', keepUnrevoked: true })` keeps what the issuer did not confirm revoking, as
above; the caller must call it again later. Manager removal and replacement use that; failed-add cleanup
attempts revocation and purges locally even if the OP fails. Cache stores can be shared; storage
capability caches remain partitioned by storage ID. No credentials move when switching.

Removal matches both WebID and scope, preserving a newer replacement's pointer in other managers.
Restore adopts the currently remembered scope. Durable sessions are checked before cached credentials
leave the core; a missing pointer or credential emits expiry, with checks fenced against newer lifecycle
operations. Disposal also closes pending and retiring cores and cancels revocation deadlines; it keeps
remembered sessions available for restoration.
Expiry advances the scope's session generation and refuses fetch/restore until explicit login succeeds.
Failed or cancelled login leaves that expired state in place. All cores using the same scope share its
generation; use the manager's separate scopes for independent accounts. `restore({ signal })` supports
cancelling an OIDC restore, and manager disposal aborts its restores before any further core creation.

For React, use `AccountsProvider` and `useAccounts` from `@jeswr/suite-sdk`; existing `usePodAuth`
consumers follow the active core. A single account is a manager with one account, so a separate
single-session fallback is unnecessary. Existing `PodAuthProvider` usage keeps working.

## Open a resource shared from another pod (resource grants)

The credential boundary only covers the account's own storages. To read or write a private
resource someone shared from their pod, the user consents once and the app records a grant:

```ts
import { ResourceGrantError } from '@jeswr/pod-auth';

// Only in the click handler of a consent screen that names the origin and resource.
try {
  await auth.grantResource('https://alice.example/sheets/budget/');
  const response = await auth.fetch('https://alice.example/sheets/budget/workbook.json');
} catch (error) {
  if (error instanceof ResourceGrantError) showRefusal(error.reason);
}
```

There is one grant mechanism with one set of rules, all enforced in the core:

- A grant is a container (trailing `/`, covering its descendants) or one exact resource, in its
  canonical HTTPS spelling (loopback HTTP only with `allowInsecureLoopback`). Queries, fragments,
  credentials, trailing-dot hostnames, dot or encoded segments, `//` and non-canonical spellings are refused
  (`invalid-url`), as are whole origins (`origin-wide`), anything inside or containing the
  account's own storages or storage endpoints (`own-storage`), and anything inside a path-based
  issuer or containing the issuer, its discovery documents, a metadata endpoint or a dot-prefixed
  path segment on the issuer's origin (`protocol-endpoint`).
- It needs a signed-in account (`signed-out`) and, where the browser reports user activation, a
  user gesture (`no-user-activation`). That check is transient (any recent click passes) and absent
  outside browsers, so it is defence in depth only: the app's consent screen, naming the origin and
  resource, is the control.
- An app may keep the user's agreement to one exact resource and pass `{ agreedBefore: true }` after a
  reload, when there is no gesture. That waives only the activation check, and never for a container
  (trailing `/`), which always needs the gesture. The app must keep the agreement per account, let the
  user see and withdraw it, delete it at sign-out, and re-check it right before the call and after it.
- Reads and writes inside a grant get the account's Solid-OIDC credentials, reusing its session
  (no second authorization). A request that starts inside a grant never follows a redirect,
  natively or after a 401: with the default `redirect: "follow"` it rejects with a `TypeError`, and
  an explicit `manual` mode returns the redirect as it is. Outside browsers that response exposes
  its `Location`: never pass it to `auth.fetch` unless `isWithinGrantedScope(location)` is true.
  Request containers with their trailing slash, since even a same-grant redirect rejects. A grant never becomes a storage
  (`Identity.storages`), an authorization-server trust anchor, a UMA/LWS resource or a login
  context, so UMA and LWS exchanges for a granted URL are refused, and a grant server's 401s
  cannot force the shared session to renew.
- Grants live in memory on the account's core: each account in an account manager has its own,
  and logout, expiry, session supersession and `dispose()` end them. Switching accounts neither
  ends them nor emits a `grants` event. Queued work must record its WebID and grant root, then
  re-check `manager.authFor(webId).isWithinGrantedScope(url)` and send with
  `manager.fetchFor(webId)`. A reload ends every grant.
- Granting a URL inside an existing grant returns that covering grant, so revoking it ends access
  to everything beneath it. With `{ exact: true }`, and always with `agreedBefore`, only a grant for
  that same URL is reused: any other is recorded beside the container's, and revoking one leaves the
  other. Use it for a resource whose agreement can be withdrawn separately.
- Grants are not reference-counted. Without `exact`, every caller (view, tab of the app, queued job) that grants the
  same URL, or a URL inside an existing grant, receives the same frozen grant object, and one
  `revokeResource` ends it for all of them: their next credentialed send fails closed and their
  reads go out without credentials. Revoke only when the user stops sharing that resource
  everywhere in the app. An app that lets several views hold one grant and release it separately
  must count its holders itself and revoke when the last one releases it; a released view must
  not call `revokeResource` on a grant another view still uses.
- `grants()` lists them. `revokeResource(grant | root)` ends a grant immediately. Each credentialed
  send checks the current boundary, including retries of requests already in progress, synchronously
  before transport starts: no credentialed send for a grant begins after `revokeResource` returns.
  A send that had already started before the revoke completes as it is.
- Redirect confinement is decided by the URL a request starts at. A request that starts in your own
  storage keeps normal redirect handling: if your own server redirects a safe-method request into
  a grant, its 401 there is answered with credentials, and that grant's server can redirect it back
  into your own storage, where a 401 is answered with credentials again (every credentialed hop is
  inside the account's boundary). A grant's server cannot
  start this on its own; it needs your own storage to redirect into the grant first.
  `isWithinGrantedScope(url)` checks scope synchronously, and `on('grants', …)` reports every change
  with the new list in `event.grants`. `withinResourceGrants(grants, url)` is the pure matcher.

These members are optional on `PodAuth`; agents and test doubles may omit them.

## What reaches into the pod from above (`accessAboveStorage`)

On a server with ACP the rules of the folders above a pod apply inside it (Community Solid Server
does this), and the owner cannot read them. `auth.fetch` cannot find out either: above the pod it
sends no credentials, so the server's 401 says nothing about signed-in accounts.

```ts
const above = await auth.accessAboveStorage?.(storageRoot, { signal }); // one of identity.storages
```

| Answer | Meaning |
| --- | --- |
| `"closed"` | 403 to a request that carried this account's token. If the 403 is the server's access decision, the folders above give the account no Read. |
| `"open"` | A success or 404, with or without the token: they let it, every account or everyone read. |
| `"none"` | The storage is at its origin's root. No folder is above it, and nothing is sent. |
| `"unknown"` | Anything else. Treat it like `"open"`. |

It is the one exception to the credential boundary, and it is narrow. The account's Solid-OIDC token
goes to a random name, chosen here, in the folder that holds a storage **learned from the WebID**
(not a configured root, a storage endpoint or a grant), on the storage's own origin, by HEAD, and
only after that address answered a first request without credentials with a 401 challenge.
`boundary.eligible` can veto it. Redirects are refused, cookies omitted, and no sign-in, picker or
`challenge` event follows. A `DPoP-Nonce` challenge to that request gets one more, to the same address
with a new proof, so the token can be sent twice. `auth.fetch`, `Identity.storages` and grants are
unchanged. It ends after 10 seconds and rejects only with your own `signal`'s reason. A token refresh
that is running then is not cut off: it finishes and is kept, so the account stays signed in.
(The same holds for `fetchFor`'s extra origins. Aborting `auth.fetch` during a refresh can still lose a
rotated refresh token, and with it the session.)

A 401 is never `"closed"`: a dropped, expired or refused token gets one too. CSS 7.2.0 answers 401
without credentials, 403 to an authenticated agent without access and 400 to a token it does not
accept (`PermissionBasedAuthorizer`, `DPoPWebIdExtractor`). A 403 to the first request is `"unknown"`
as well, since no token was attached. The call cannot tell who wrote a 403: a proxy or server that
answers 401 to strangers and 403 to any request with an `Authorization` header, or to a token it does
not accept, gives `"closed"` without the folders' rules being consulted. UMA and LWS challenges are
not answered, so those servers are `"unknown"`. It asks about Read by this account through this app: a rule for another person, app or
issuer, or for Write or Control without Read, does not show. pod-access's `signedInAbove` takes this
call. Optional on `PodAuth`; agents omit it.

## Session lifecycle

Optional `storage.sessions` and `storage.caches` accept structural async key-value stores, namespaced
by client configuration. Metadata and refresh-only session records use separate stores; access/ID
tokens and client registrations stay in memory. Browser defaults use `createBrowserCaches` with
IndexedDB and a shared fence; Node defaults use memory. Storage failures propagate. `clock` supplies
event timestamps; protocol expiry validation remains in the engine.

`restore()` reads the last-active account pointer and attempts a DPoP refresh grant without opening
interactive authorization. The same non-extractable ES256 private key and exportable public key are
persisted beside the refresh token under `(issuer, WebID, actual client_id, DPoP public key)`, within
the app namespace. Separate grants for the same account keep their own credentials and refresh locks;
rotation updates only the matching grant. Logout can find any remaining superseded grants across reloads.
An unloadable, extractable, mismatched or non-ES256 key discards the credential before redemption.
Access and ID tokens stay in memory. Rotation is persisted before an identity or restore event is exposed.
Web Locks serialize refreshes across tabs; Node falls back to keyed FIFO locks within the current realm
when Web Locks are unavailable. The fallback does not coordinate separate workers or processes.
Browsers without Web Locks fail closed.

A definitive `invalid_grant` deletes the dead credential, then permits one `prompt=none` authorization
through `ui.getCode`. That hook must honor `prompt=none`; restore never falls back to an interactive
attempt and never creates an iframe. Initial login requests consent directly. Transient refresh,
network and discovery failures return `null` and retain the credential/pointer for a later retry.
Storage failures reject. `remembered()` reads only the last-active public pointer and returns zero or one
`{ webId, issuer }` records, without loading credentials, contacting the issuer or invoking UI.
The pure `decideSilentRestore` decision and its tests are ported verbatim from solid-session-restore
(the test import path is relocated); they remain internal to pod-auth.

`logout()` revokes stored refresh tokens through the engine when the issuer advertises RFC 7009,
fences in-flight work, purges all sessions/keys and the remembered pointer for this client configuration,
and emits `logout`. It also works on a fresh instance without redeeming the stored token. Revocation
and storage failures reject after cleanup has been attempted and the event emitted. Caller-owned data
outside the auth namespace is preserved. Local logout does not sign out the OP browser session.
Listen for `logout` to clear application capability caches. A subsequent login can select another account.

### Refresh tokens in a separate store (`refreshTokens`, MOB-P4 S12)

A native app passes `refreshTokens: { get, set, delete }` (for the Capacitor suite,
`createRefreshTokenStore` from `@jeswr/suite-native`, over the platform secure store). Each call
receives a `RefreshTokenGrant`: `{ issuer, webId, clientId }` plus `grant`, the lowercase hex SHA-256
of the stored credential tuple, which separates independent grants of one account and survives
rotation. Without the option nothing changes: records keep their refresh token, as on the web.

With it, every record in `storage.sessions` is written without `refreshToken`. The token is written
first, then the record, so a failed write never leaves a record whose token belongs to another write.
The DPoP key pair is validated before reading a token for refresh or revocation. Neither
`remembered()` nor the restore presence check reads a migrated token, so a refused unlock
prompts at most once per restore.

During `restore()`, `get(grant, { signal })` receives the restore's cancellation signal. It aborts
once every caller waiting on the restore has cancelled (`restore({ signal })`), or the instance is
disposed or signs out; a store that shows an unlock prompt should dismiss it and reject. Reads
outside a restore (refresh on a request, revocation at logout) pass no second argument. A store
that ignores the signal is still safe: a cancelled restore publishes no identity.

Records that still carry a token (written before the option was set) are moved once per instance,
before the first read (presence checks included). The move covers every catalogued grant, including
superseded grants and other login contexts that are never restored, so no token stays beside its
DPoP key in `storage.sessions`. For each record it checks the store for that grant: a token already
there wins over the record's copy (left by an interrupted earlier move, or a rotation that
committed first). Otherwise it writes the record's token. Either way it then rewrites the record
without the token. The check reads that grant's own, normally empty, entry, so it prompts only after
an interrupted move of a gated token. A record that cannot move keeps its token, and the read that
needs it retries the move and reports any failure. Logout reads a token in place without moving it.

With `refreshTokens`, an explicit `reauthorize: true` keeps the previous grant available while
the new token and its record are saved. Each pending replacement needs one free key. A full store,
a missing replacement refresh token or a failed publication leaves the previous grant available.
After publication pod-auth attempts revocation when advertised, then deletes the displaced
token and record. Other contexts and shared credentials remain untouched. Only HTTP 400 or 401
with a complete OAuth JSON error of `invalid_client`, `invalid_grant`, `unauthorized_client` or
`unsupported_token_type` allows local deletion after an issuer refusal. If the old grant is removed without confirmed
revocation, including when the issuer has no revocation endpoint, `PodAuthOptions.onError`
receives a fixed error without credentials or issuer response details. Use it to tell the user
to review the grant at the issuer. Observer failures leave the new login usable. Ordinary logout
still reports revocation errors.

Reading a displaced token for revocation can prompt for unlock. A refused unlock, failed
deletion or inconclusive response keeps the replacement usable and the old grant listed for
logout. This includes 403, 404, 407, 408, 425, 429, server errors and stalled response bodies.
The next replacement in that context retries deferred cleanup before authorization and stops
if the retry fails. Completed deletions stay removed from the catalog. Legacy superseded grants
without a known replacement context stay listed until logout.

A failed write during refresh rotation ends the session because the issuer has already consumed
the old token. Signing out may prompt for unlock to revoke each grant. A cancelled unlock during a
direct core's `logout()` purges the grant locally without revoking it; the account manager keeps it
(see `UnlockRefusedError` above). The optional `refused(error)` tells a declined unlock from a token
that can never be read. The latter is always purged unrevoked.

A token read error during restore propagates as a storage failure. The pointer, record and token
stay in place and no `expired` event fires, so the user can unlock and restore later. Logout and
`retireIfOwnedBy` purge an unreadable grant locally without revoking it. `get` resolving `null` means the token is gone: that grant is
discarded like any unusable credential. Deleting a grant (logout, `invalid_grant`, a rejected login,
an invalid record) deletes its token too.

Use `retireIfOwnedBy(identity)` when rejecting an earlier login/restore result. Pass the original
credential-free identity snapshot (or its `{ webId, issuer, grantId }` fields): an account comparison
alone cannot distinguish a newer sign-in for the same WebID. OIDC identities now include an opaque
`grantId`, derived from the grant's public DPoP key, account, client and fence generation. Refresh
rotation retains it; a new authorization gets a new value. Installing any new grant in this namespace,
including another storage context, advances the stored owner. Refreshing an older grant never reclaims
ownership. The owner is public metadata only; access tokens and issuer-only credentials remain in memory.
`grantId` is an ownership tag, not a secret or a capability; knowing it does not authorize access.

**Breaking interface change for external implementers:** `PodAuth.retireIfOwnedBy(expected)` is
required. Update custom implementations and test fakes to return `GrantRetirementResult`, comparing
the exact `{ webId, issuer, grantId }` under the same lock as credential commits and cleanup.
Implementations without a stored OIDC grant return `{ retired: false, reason: 'no-grant' }`.
Do not emulate conditional retirement with ownership reads followed by unconditional `logout()`.

```ts
const identity = await auth.login(hint);
if (!applicationAccepts(identity)) {
  const result = await auth.retireIfOwnedBy(identity);
  // result: { retired: true } or { retired: false, reason }
}
```

The ownership check and the complete logout cleanup/revocation hold one exclusive namespace mutation
lock. Every credential commit takes this lock before the engine's fence lock, including commits from
login, refresh, restore, UMA and LWS. New commits wait through cleanup; work from a superseded generation
cannot subsequently publish credentials. Success has the same namespace-wide purge and `logout` event
as `logout()`, including cleanup attempts and notification before rejecting a revocation/storage failure.
Skipped results leave credentials, fence generation, identity and events untouched. Reasons are
`missing-grant` (no identifier supplied), `no-grant` (no usable owner record, including legacy sessions
until their next commit), `owner-changed` (different WebID/issuer), and `grant-changed` (newer grant for
the same account). Agents have no stored OIDC namespace and return `no-grant`; use their `logout()`.
If retirement wins the lock before another tab's in-flight sign-in commits, retirement supersedes
that sign-in: its stale commit fails with `SessionSupersededError`. A sign-in that commits first
changes ownership, so retirement of the earlier snapshot skips.

Web Locks coordinate cooperating pod-auth instances in all tabs/workers sharing the origin's storage
partition and the same client/callback namespace and stores. Node's keyed FIFO fallback coordinates
only the current realm, not separate processes/workers. Browsers without Web Locks fail closed.
Custom stores must preserve the same namespace and fence across participating instances. Direct store
edits and older pod-auth versions that do not take the mutation lock cannot participate in this guarantee.

`on` returns an idempotent unsubscribe function. `login` fires once when an identity is established,
including reactive authentication; `challenge` fires when a provider accepts an authorized 401.
Each event contains `type`, an identity snapshot and `timestamp`; challenge events also have `url`.
Observer exceptions do not interrupt authentication. `restore` fires when a remembered session is rebuilt; `expired` fires when its credential is gone;
`logout` fires after cleanup, including failed revocation. Identity snapshots include the current boundary roots.

LWS supports both RFC 9728 `resource_metadata` and legacy Bearer `as_uri`/`realm` challenges.
The default `oidc-id-token` subject reuses the selected Solid session; no second OP login is needed in
that credential context. Discovery bindings are verified before acquiring a subject credential.

Node agents use `@jeswr/pod-auth/node`:

```ts
import { forClientCredentials, forCid } from '@jeswr/pod-auth/node';

const service = await forClientCredentials({
  issuer: 'https://op.example/', clientId, clientSecret,
  boundary: ['https://pod.example/agent/'],
});
const agent = await forCid({
  documentUrl: 'https://agent.example/id', keyId: 'https://agent.example/id#key-1',
  privateKey, // caller-provisioned, non-extractable ES256 CryptoKey
  boundary: ['https://storage.example/agent/'],
});
```

Node factories accept an optional trusted `fetch`, captured at construction without changing
`globalThis.fetch`. Protocol endpoint and loopback checks still apply on every hop.

### Restoring a CID agent across processes

`forCid` defaults to memory. Pass a `sessionStore` to record an explicit login. Supply the same
caller-owned, non-extractable ES256 key on restart. The two Node agent types can share a store.

```ts
import { fileSessionStore, forCid, restoreCid } from '@jeswr/pod-auth/node';

const options = {
  documentUrl: 'https://agent.example/id', keyId: 'https://agent.example/id#key-1',
  privateKey, boundary: ['https://storage.example/agent/'],
  sessionStore: fileSessionStore('/var/lib/my-agent/session.json'),
};
const agent = (await restoreCid(options)) ?? (await forCid(options));
```

The signed login record binds the document URL, key ID and expiry to a dedicated CID session
identifier. It contains a version, kind, expiry and signature. Private keys and Bearer tokens
stay out of the store. Restore checks the signature, the live document's authentication method
and possession of the caller's key. The boundary comes from the caller. Token exchange still
requires a trusted LWS challenge.

`restoreCid` requires a store and returns `null` for a missing, expired or unverifiable login,
including a failed document lookup. It leaves the slot alone so a concurrent login survives.
A fresh login replaces the record. Restore never extends the 24-hour lifetime. Logout removes
the record, though a copy can be replayed until expiry by someone with the authorized key.
If removal fails, logout attempts to overwrite the signed record with an inert marker and
rejects with the original error. Retry logout when the store recovers. If both operations
fail, the previous login remains restorable until expiry.
Both Node restore factories accept an optional `signal` in their options and reject on cancellation.
An already started store operation may finish. Neither factory falls back to login on its own.

### Keeping a client-credentials session across processes (`sessionStore`)

By default a Node agent keeps everything in memory and its DPoP key is generated non-extractable,
so a new process always requests a new token. Passing `sessionStore` is the opt-in to change that:

```ts
import {
  fileSessionStore, forClientCredentials, restoreClientCredentials,
} from '@jeswr/pod-auth/node';

const options = {
  issuer: 'https://op.example/', clientId, clientSecret,
  boundary: ['https://pod.example/agent/'],
  sessionStore: fileSessionStore('/var/lib/my-agent/session.json'),
};
// Resume the stored session if there is one; otherwise log in (which stores the new one).
const agent = (await restoreClientCredentials(options)) ?? (await forClientCredentials(options));
```

**The trade-off.** Resuming means the DPoP private key has to leave the process. With
`sessionStore`, pod-auth generates the ES256 key pair extractable, exports the private key once as
a JWK, and from then on signs with a non-extractable import of it. pod-auth drops its copy of the
JWK as soon as the token it belongs to has been written. Without `sessionStore` nothing changes:
the key is never extractable and nothing is written anywhere.

**What is stored.** One record per issuer and client identifier, under a key that is a SHA-256 hash
of both (several agents can share a store). The issuer and client identifier are in the clear. The
access token, its expiry and the private DPoP key are sealed with AES-256-GCM under a key derived
from the client secret (HKDF-SHA-256, with the issuer and client identifier bound in). The client
secret itself is never stored, and neither is a WebID, storage roots or anything else. A token the
issuer returns without an expiry, or with one more than 24 hours ahead, is not stored.

**What the sealing does and does not give you.**

- Someone who can read the store, or a backup or snapshot of it, but does not have the client
  secret cannot use the token or the key.
- Someone who can write the store cannot plant a session: a record that was not sealed with this
  client secret, or was changed afterwards, does not open, counts as "no session" and is deleted.
  So `restoreClientCredentials` with the wrong `clientSecret` resolves `null`.
- A writer can still delete a record (the agent logs in again) or put back an earlier record of
  the same agent that it copied, including after a logout. That record works until its token
  expires. Keep write access as closed as read access.
- Whoever has both the store and the client secret has the token until it expires, from any
  machine, which the non-extractable default prevents. They could request tokens anyway.
- The client secret must be high-entropy, as issuers generate them. A record lets its holder test
  guesses of the secret offline, so never use this with a short or human-chosen secret. A secret
  shorter than 16 characters is never used to seal or open a record: the agent then works in
  memory only, `onSessionStoreError` is told once per token, and `restoreClientCredentials`
  resolves `null`. Length is only a floor; it does not make a guessable secret safe.

**`logout()` does not revoke the token.** It ends the session in this process and deletes the
stored record for this issuer and client, whichever process wrote it. Client-credentials tokens
cannot be revoked here, so the token stays valid at the issuer until it expires: a copy of the
record taken earlier, together with the client secret, keeps working until then. Another running
process that shares the record keeps its in-memory session and stores a new record at its next
renewal.

**`restoreClientCredentials(options)`** takes the same options as `forClientCredentials` and
requires `sessionStore`. It resolves a ready `PodAuth`, or `null` when there is no usable session.
It never requests a token: the only network request it makes is issuer discovery.

- The record must open with the client secret for exactly the issuer and client identifier in the
  options, hold a well-formed token (RFC 6750 `b64token`) and an ES256 key whose halves match, and
  by `clock` (default `Date.now`) have more than 30 seconds and at most 24 hours left. The protocol
  engine applies the same 30 second margin by the wall clock. Anything else is "no session" and the
  record is deleted. A failed discovery is also `null`, and keeps the record.
- The credential boundary and the identity come from the options, exactly as for a new login. The
  record cannot widen the boundary or supply a WebID or storage list: none is read from it.
- After a restore the agent behaves like any other: when the token is close to expiry or a server
  rejects it, the next request obtains a new one with the client secret and stores it.

**Store failures.** A write or removal that fails never fails a login or a request; the session
is then just not restorable. A store call that has not settled after 5 seconds is abandoned and
treated as failed, so a stalled store delays a login by at most two such waits.
`onSessionStoreError(error)` is called with the store's own error each time (a fixed `Error` when
a record could not be sealed). A failed read makes either restore factory reject with that
error, and a removal that fails during `logout()` makes it reject after the in-memory session is
gone and the `logout` event was emitted. pod-auth never puts token or key text in an error; a
custom store must not either.

**Order of store calls.** The queue includes signing and sealing in the same 5-second budget
as the write. One agent's calls reach the store one at a time, in the order it issued
them, and an abandoned call still runs to its end before the next one starts. So a slow write
that lands after its 5 seconds can never land after a removal issued later: `logout()` resolves
only once its removal has run behind that write, or rejects if that takes more than 5 seconds
(the removal still runs when the write finally settles). A store call that never settles holds
back every later call of that agent; each is reported as timed out. Order between different
agents or processes sharing a custom store is that store's own business; `fileSessionStore`
provides it.

**`fileSessionStore(path)`** is a `KvStore` in one JSON file. Put the file in a directory that
only the agent's user can write, such as a 0700 directory of its own:

- It creates the file with mode 0600, and a missing parent directory with mode 0700.
- Several processes on one machine in one PID namespace can share the file. A writer publishes
  a populated 0700 directory at `<file>.lock` by atomic rename, re-reads the file, writes a
  temporary file beside it and renames it into place. Readers see a whole version. Writes apply
  in lock acquisition order. Coordinate separate agents if logout must also stop future renewals.
- On POSIX the parent directory must be owned by the effective user, must not be a symlink and
  must deny group and other writes, even with the sticky bit set. Use a private directory.
- It refuses to use (rejects, without reading the contents) a symbolic link, anything but a regular
  file, a file with a second hard link, a file over 256 KiB and, on POSIX, a file with any mode bit
  outside 0600 or not owned by the effective user. An empty file is an empty store. A file system
  that reports more than one link for an ordinary file (some FUSE and network mounts) is therefore
  not usable. Reads take no lock: a reader whose file is replaced while it reads gets the whole
  version it opened.
- It refuses a file that is not one of its own session files and does not overwrite or delete it,
  so a mistyped path does not destroy another file. This is a check before the write: it holds
  against other users because the directory is private, not against the same user.
- Removing the last entry deletes the file. Temporary files left by a crash (which hold a sealed
  record) are removed by the next change, and by the first use of a store once a minute old.
- Not covered: ancestors of the directory are not checked, so do not use a path that another user
  can rename further up; ACLs that grant more than the mode bits show are not seen; and a session
  file that is itself a bind mount cannot be renamed over, so nothing is ever stored there (mount
  the directory instead).
- A writer waits up to 3 seconds by a monotonic clock, including when it cannot verify the
  owner. This allows a writer from an earlier version to finish. Paused writers retain their locks.
  The filesystem must support atomic rename that refuses to replace a populated directory.
  Automatic recovery removes only a confirmed dead owner's marker. Release retries busy
  non-recursive directory removals twice, including Windows permission errors from open handles.
- On Linux the marker binds the host name, machine ID when available, and PID namespace
  in a fingerprint. A mismatch prevents a PID probe. The store needs
  `/proc` for the boot ID, PID namespace and process start ticks. These distinguish a reused
  PID from a live writer. Recovery across a reboot also requires a matching stable
  `/etc/machine-id`. A Linux chroot or sandbox without these procfs entries cannot write
  or remove sessions. On other platforms PID reuse can delay recovery. Keep the file local
  to one machine and PID namespace.
- **Upgrade note.** Stop older writers before switching protocols. Legacy lock files and
  PID-only owner markers block changes until removed after confirming all writers have stopped.
  Move files out of shared writable directories such as `/tmp` into a private directory.
  A write sweeps matching staging directories of confirmed dead owners. Unidentified staging
  directories can remain after a crash and contain no session data.
- On Windows there are no POSIX modes or owners: the directory, mode and owner checks are skipped,
  links are only checked before the open, and the file inherits its directory's permissions. Keep
  it in a directory only the service account can use.

**Container restart recovery.** A persistent volume can retain a lock from a stopped container.
A restart can change the PID namespace or hostname even on the same boot. A second live
container can look identical to this case. After the wait, the error names the lock path.
**Stop all writers using the volume first.** Remove the indicated `<file>.lock` directory and
retry, or create a store for the recovery operation with
`fileSessionStore(path, { breakForeignLock: true })`.

The option applies only to the first lock acquisition. It can remove one well-formed foreign
marker that stayed unchanged for the full wait. Reads leave the option available. A live
local owner, a malformed marker or a successor never qualifies. Resume normal operation with
the default store. Breaking a lock while a writer is still running can lose its changes.

Any other `KvStore` (the same `getItem`/`setItem`/`removeItem` shape as `storage.sessions`) works;
it receives a plain JSON object. Protect it against writers as well as readers, and remember that
its backups hold a usable token for anyone who also has the client secret, until the token
expires.

The same Node entry exports `createNodeOidcClient`, `ServerAuthorizationState`,
`exportServerDpopKey`, `importServerDpopKey` and `SERVER_MAX_REPLAY_BODY_BYTES` for trusted
server login brokers. This split callback protocol delegates to reactive-authentication's
server OIDC client, with S256, state, nonce, ID-token signatures and bounded DPoP nonce retries.
Its caller must encrypt pending state and the private JWK envelope, consume callbacks once,
claim refresh ownership atomically, persist rotation before use, and scope every resource fetch.
The envelope retains the original private JWK for JSON-only encrypted server vaults; signing
keys are imported as non-extractable. Browser persistence continues to store CryptoKeys only.
It also exports `storageDescriptionRoots(storage, { fetch }, { signal, allowInsecureLoopback? })`,
the storage-description reader behind the LWS realm rule: it returns the roots an LWS or Solid
description advertises (no credentials, no redirects, `[]` on any failure). The roots are claims;
a broker must still require each one to lie inside the session's stored roots.

Both factories establish an identity before returning. Client credentials use a DPoP grant and report
the configured client identifier as the subject, with no inferred WebID. They send their credentials
with the first request to their own roots, because a publicly readable resource never asks for them
and would answer the agent as a stranger. Outside those roots they are never sent. CID mode signs short-lived,
AS-audience JWTs with `sub = iss = client_id = documentUrl`, exchanged for storage Bearer tokens.
Before exposing a CID identity or signing a subject token, pod-auth dereferences the CID document
without credentials or redirects, requires the exact `JsonWebKey` method, controller and
`authentication` authorization, and proves that its public key matches the supplied private key.
An unresolved, unauthorized or mismatched method rejects; there is no OIDC fallback or implicit key generation.

The equivalent core configuration is
`lws: { subject: { cid: { documentUrl, keyId, privateKey } } }`. CID mode is an agent identity,
so UI hooks are unused; configuration without a signing key fails closed. CID URLs require HTTPS and
`keyId` must be an absolute fragment URL in the same document. ES256 is the supported agent algorithm.
Agent credentials, access tokens and keys stay in memory unless a client-credentials agent is given a
`sessionStore` (above). `restore()` on an agent returns its existing live identity or null and never
reads a store; use `restoreClientCredentials`. `remembered()` is empty. Logout fences outstanding work, clears token caches, and requires
CID resolution again on the next login. The caller owns provisioning and retention of the signing key.
Node factories require explicit static roots. Core CID mode also needs configured roots for authenticated
resource access: a CID subject does not implicitly authorize storage origins.

React consumers mount one provider and read `usePodAuth()` from `@jeswr/pod-auth/react`:

```tsx
<PodAuthProvider auth={auth}><App /></PodAuthProvider>
// Or provide config={options} to construct the core once.
const { status, identity, webId, fetch, nonInteractiveFetch, login, logout, error } = usePodAuth();
```

The provider silently restores once on mount, including StrictMode effect replay, and reports
`restoring`, `unauthenticated` or `authenticated`. Authentication depends on identity rather than
WebID presence, so CID and client-credentials agents work too. Login/restore/logout/expired events
from the same core instance update React even when initiated elsewhere. Late restore results cannot
overwrite a newer lifecycle event; unmount removes subscriptions and ignores delayed work.
Fetch and action handles remain stable across renders. Login takes the core's optional `{ webId, issuer }`
hint; action failures reject and populate `error`, while aborted login is suppressed. The next action
clears the error. React is an optional peer and is imported only through the React subpath.


The Node-only `@jeswr/pod-auth/testing` subpath exports `createMockOp`, `createMockLwsAs` and `createMemoryStore`.
The mock OP ports the imported protocol test helpers to an injected HTTPS transport, checking actual
PKCE, state/nonce, DPoP signatures/binding/replay and LWS ID-token exchange. It also supplies a fake
`getCode` UI hook. The separate mock LWS AS supports both challenge forms and validates signed OIDC/CID subjects, audiences and CID replay. Install its fetch as the pristine transport **before** constructing auth in tests.

```sh
pnpm --filter @jeswr/reactive-authentication run build
pnpm --filter @jeswr/pod-auth run lint
pnpm --filter @jeswr/pod-auth run build
pnpm --filter @jeswr/pod-auth run typecheck
pnpm --filter @jeswr/pod-auth run test
```

Tests enforce 100% branch, function, line and statement coverage, including adversarial behavior.
