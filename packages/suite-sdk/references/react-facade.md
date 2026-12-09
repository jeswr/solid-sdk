<!-- AUTHORED-BY Claude Opus 5.5 -->

# suite-sdk React façade: full reference

The detail behind the "React façade" section of [`SKILL.md`](../SKILL.md). Read it completely
before changing `src/react/*`, `src/testing.ts` or the façade rows of `classifyError`.

Source: `src/react/` (`provider.ts`, `hooks.ts`, `connection.ts`, `context.ts`, `profile.ts`,
`provenance.ts`); fakes in `src/testing.ts`. All exported from `./react`.

**Provider.** `<SuiteSdkProvider manager={…}>` (caller-owned `AccountManager`: restored here,
never disposed here) or `<SuiteSdkProvider clientId redirectUri ui authOptions?>` (the provider
creates and owns the manager; disposed only after a real unmount, not StrictMode's replay).
Other props: `idp` (default issuer for `signIn()`), `storageUrl` (one of the active account's
storages; default `storages[0]`), `clientIdDocument` (`useClientId()`), `selfRegistration`
(`caps.selfRegistration`), `adapters` (service seams, read once on mount). It wraps
`AccountsProvider`, so `useAccounts()` (unchanged, `Identity` snapshots) and `usePodAuth()` work
below it; everything below the accounts boundary remounts when the active account's core
changes. The description cache and the profile cache live above that boundary and are shared
across switches (one discovery per storage, not per switch). The provider splits its context
into stable services (manager, adapters, caches, restore gate; created once) and changing shell
state (restoring, expiries, `clientId` memoised by its `url`/`name`/`logo` fields, idp, …). The
active connection depends only on the account, its storage and the services, so an inactive
account expiring, `dismissExpired` or a parent re-render (even with an inline
`clientIdDocument`) never rebuilds it. A provider-owned manager is created in a ref, so
StrictMode's double render creates one manager, disposed on real unmount.

**`useSession()`** → `{ status, account?, fetch, expired, signIn, signOut, dismissExpired }`.
`account` (`{ webId, issuer, storages, protocol }`, no name/avatar: use `useProfile`) is set
only while `signed-in`. Expiry state is derived from data, never a latch:
- the tracker keeps a set of expired WebIDs (`session.expired`), including inactive accounts and
  accounts that failed start-up restore. A WebID leaves the set when it signs in again (it was
  absent from the manager since expiring, or its `grantId` changed), on `dismissExpired(webId?)`,
  or on `signOut({ all: true })`;
- `status === "expired"` iff the account that was **active** expired, including the account
  active at the last visit (pod-auth's `manager.rememberedActive()`) expiring during start-up
  restore even if another restored: the user chooses, and `dismissExpired` carries on as the
  restored account. When the manager has no `rememberedActive`, or it returns null, any
  restore-time expiry counts. An inactive account expiring, at start-up or later, only extends
  `session.expired`. pod-auth's manager auto-selects another account on expiry; the
  façade does NOT follow it: no connection is made, `fetch` rejects `SessionExpiredError`, and
  storage calls reject `unauthenticated` until an explicit action: `signIn({ webId })`
  (re-auth in place), `useAccounts().switchTo/add/remove`, or `signOut()` (which, while expired,
  only dismisses that expiry). Explicit actions acknowledge the active expiry; the set is kept.
- `signIn({ issuer?, webId? })` = manager `add(hint)` (defaults to `{ issuer: idp }`);
  `signOut()` removes the account active when it runs (live state, not the render's),
  `signOut({ all: true })` every account.

**Interactive vs background fetch (pod-auth `nonInteractiveFetch`).** Only imperative
`useStorage()` calls (user actions) use the account's interactive `fetch`. Everything that
fetches on render or in an effect uses `nonInteractiveFetch`: discovery (run once, over
`nonInteractiveFetch`; the interactive client is built from that discovery's recorded responses,
falling back to `nonInteractiveFetch` for anything it did not send, and switches to the
interactive fetch only once built, also on `refresh()`: no interactive request before the app's
first `useStorage()` call, whatever the description cache holds),
`useResource`/`useContainer` (`connection.backgroundClient()`), `useSearch`, outbox replay,
notifications (subscribe and poll), the type index, inbox detection and `useProfile`. None of them
opens a sign-in or authorization popup without a user gesture. A read that would need one gets
the server's 401: `StorageError("unauthenticated")`, and `ReadState.category` (=
`classifyError(error)`, set whenever `error` is) is `reauth`. Offer a button: while signed in,
retry with `useStorage().read` from the click (interactive, no new login; `signIn()` would run a
full new login and remount the subtree); while signed out or expired, `useSession().signIn()`. `useProfile` reads the active account's
own profile with its `nonInteractiveFetch` and any other WebID with `credentials: "omit"`.

**`useCapabilities()`** → `{ caps?, features?, loading, error?, refresh }`. `caps` is undefined
until features are known (gate on `=== true`). `hasInbox` comes from the active profile's
`ldp:inbox` (Solid only; unreadable profile = false). `refresh()` re-resolves in place
(`cache.delete` + discovery) on the same connection: data, outbox and subscriptions are kept and
the previous `caps` stay until the new ones arrive; a failed refresh keeps them and sets
`error`; on a connection that failed it retries, and every `useResource`/`useContainer`/
`useSubscription` of that connection reads or subscribes again (snapshot `attempt`). An account
with no storage reports an error.
`caps.move` is false on Solid (emulated move): do not gate the move action on it.

**`useStorage()`** returns one stable façade per account session (identity does not change on
connection or discovery). Calls made while restoring or connecting wait for the connection;
calls made during restoring are handed to the restored account (no previous identity existed).
After the session ends calls reject and never reach another account: after a switch or
sign-out (the slot or connection closed) with `SessionEndedError` (`unknown`); while signed out,
expired or without storage, or once restore ends without a session, with a plain
`StorageError("unauthenticated")` (`reauth`). Both have `code: "unauthenticated"`. `client`, `root`,
`protocol` are getters of the current client. `listAll` collects every page (≤ 10 000, repeating
cursors fail `invalid-response`). `write`, `writeRdf`, `create` and `delete` default to
`offline: 'queue'` when an outbox exists; `requiresOnline: true` sends directly. `patch`, `move`
and `setMetadata` are never queued (solid-offline does not queue them; recorded deviation from
SDK-APP-01's "move" wording).

**Outbox.** One outbox per (WebID, storage): solid-offline `createOutbox` with namespace
`suite.<64-bit hash of the storage root>` (`outboxNamespace`), so a storage's queue is never
replayed against another storage. No IndexedDB → no outbox (direct sends). Replays when the
connection is ready and on `online`; stops on close. `useOutbox()` without an argument reads it;
`useOutbox(outbox | null)` keeps its old behaviour. `resolve` accepts a `ConflictRecord` or ID.

**`useResource(url, parse)` / `useContainer(url)`** → `ReadState` (`etag, error?, category?,
loading, stale, fromCache, refresh`) plus `data` / `listing`
(`{ url, etag, entries, total }`). One read per (connection, URL), stale-while-revalidate:
`refresh()` keeps data while loading; a failed refresh keeps data and sets `error`. State is
tagged with its target, so another account's data is never rendered. `fromCache`/`stale` come
from the worker's `X-Solid-Offline-Cache` header **of this read's own responses**: each read
sends a private tag header (`x-suite-sdk-read`, 128 random bits per read: `crypto.randomUUID`,
or `crypto.getRandomValues` hex outside secure contexts) that the connection's
fetch wrapper strips before the request leaves the page (from `init` and from a `Request` input)
and uses to record provenance per read; tags it did not open are stripped and ignored. Overlapping reads of
one URL (another hook, `useStorage().read`, a model's `readRdf`) cannot change it. `parse` may be
async and may change between renders.

**`useSubscription(url, handler, { recursive?, onError?, onResync? })`** over pod-notifications
(`depth: 'recursive'` when asked). Events map to `{ url, type: create|update|delete, at, actor?,
change }` (Create/Add → create, Delete/Remove → delete, else update). Closed while the document
is hidden; on becoming visible `onResync(pausedAt)` fires, then it resubscribes. `onError` gets
refusals and a `SubscriptionClosedError(reason)` when the server closes an established
subscription (never for the hook's own close).

**`useProfile(webId)`** → `{ displayName?, avatarUrl?, loading, error?, refresh }`, cached per
(fetch, WebID); failures are not cached; `refresh()` reloads every reader of that WebID.
Chains: name `vcard:fn` → `foaf:name` → `schema:name`; avatar `vcard:hasPhoto` → `foaf:img` →
`schema:image` (http(s) named nodes without userinfo); names lose bidi/zero-width characters
and are capped at 80 code points. The default reader uses fetch-rdf (no redirects, 256 KiB,
10 s). The profile model is a local `ProfileAgent` over `@rdfjs/wrapper`'s `TermWrapper`, not
`@solid/object`'s `ProfileAgent`: a recorded deviation from SDK-APP-01's wording.

**`useSearch(query)`** without a second argument searches the active storage: server ACQ when
`serverSearch` is available, else `adapters.createLocalSearch` (default: none, empty results).
**`useTypeIndex()`** is pod-type-index's `createTypeIndex` for the active storage (same waiting
rules as `useStorage`). **`useClientId()`** → `{ url?, name?, logo? }`.

**Testing (`./testing`).** `createFakeSuite({ protocol?, accounts?, signedIn?, expiredOnRestore?,
rememberedActive?, memory?, adapters? })` → `{ Provider, manager, adapters, storage(webIdOrRoot?), setOnline,
setCacheProvenance, notify, closeSubscriptions, subscriptions, requests }`. `Provider` takes
`storageUrl`, `idp`, `clientIdDocument` and `selfRegistration`. Each account has its own
transport and a distinct `nonInteractiveFetch`; `requests` records `{ method, url, account
(null = anonymous), interactive, headers }`; a signed-in account's request into another fake
account's storage gets 403 (the fake client throws `forbidden`), so tests can assert that no
request for one account carries another's session. `requireInteraction(prefix | null)` makes
`nonInteractiveFetch` answer 401 under `prefix` (fake client: `unauthenticated`) while `fetch`
succeeds, to test the reauth path of render-time reads. Every storage call
of the fake client first goes through the account's fake transport, so offline
(`setOnline(false)` → `network`), cache provenance and expiry (`manager.expire(webId)` emits
`expired`, then removes and auto-selects like pod-auth) behave as in production. Profiles are
read from the memory storage (fallback: the account's `name`/`avatarUrl`). Queued writes need
IndexedDB: install `fake-indexeddb/auto`. In jsdom, stub `Blob` with Node's and `Uint8Array`
with `TextEncoder`'s constructor so bytes and streams share one realm.

Keep `src/react/*` at 100% coverage; every review finding (M1–M4, L1–L10) has a named test in
`src/react/{facade,hooks,units}.test.ts`, `errors.test.ts` or `refs.test.ts`; the second
review's findings (M1, L1–L6, I1, I3, probes 1–5) are in `src/react/regressions.test.ts` and
`src/react/manager.test.ts` (StrictMode manager); interactive vs non-interactive paths in
`src/react/interaction.test.ts`.
