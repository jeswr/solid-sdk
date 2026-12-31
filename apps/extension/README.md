<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Claude Fable 5.2 -->
<!-- AUTHORED-BY Claude Opus 5.6 -->
# Solid Browser Extension

A Manifest V3 browser extension that **saves pages to your own pod** and brings **Solid
sign-in to the browser itself**. [Saving](#saving-a-page) works on any page. For Solid apps it
injects a `window.solid` consent stub into every page's top frame (`login`, `requestAccess`, and `disconnect`).
Explicit origin consent adds DPoP-authenticated `fetch`, the bound profile's `webId`,
and class-management APIs. The toolbar account menu shows the signed-in WebID's avatar. The UI is built with
[`@jeswr/solid-elements`](https://github.com/jeswr/solid-elements)
so it is visually consistent with [Pod Manager](https://github.com/jeswr/solid-pod-manager)
and the rest of the [@jeswr Solid app suite](https://github.com/jeswr).

> **Scope:** auth, `window.solid`, popup/side-panel account UI, a gated shared replica,
> and per-data-class consent through `requestAccess` / `listGrants` / `revokeGrant` /
> `resolveClass` are implemented. Class resolution merges SAI registrations and Solid Type
> Indexes, then checks candidates with bounded SHACL member sampling. The built-in
> `pim:Storage` class gives whole-pod access. Offline saving is available for the extension’s own
> save form. Requests from websites are never queued.

## Saving a page

A signed-in person can save the page they are on from the toolbar popup, the side panel, the
right-click menu (page, link or selected text) or **Alt+Shift+S**. Each opens a short form to
review. The extension writes to the pod only after the person chooses **Save**.

| Saved as | When offered | Written by | Shown in the Suite |
|---|---|---|---|
| Bookmark | Always | `@jeswr/solid-bookmark` | Bookmarks |
| Recipe | The page has a schema.org `Recipe` in JSON-LD | `@jeswr/solid-recipe` | Recipes |
| Event | The page has a schema.org `Event` in JSON-LD | the Suite calendar's repository and model | Calendar |

The packages choose the folder and format, register the folder in the Type Index and check
its privacy. The form looks for an existing copy while the person types. It reads up to 2,000
entries per folder, 8 seconds at a time, and remembers what it has read. This check skips pods
whose server chooses its own folder addresses. A first save can start before the check finishes.

An existing bookmark opens as **Edit bookmark**. What the person has typed stays in the form.
They can load the saved text instead. Text selected on the page joins the note. **Save changes**
writes only the changed fields, using the package's `update` with `If-Match` on the version the
form showed. If the bookmark changed elsewhere, the form loads the latest version, keeps the
person's edits and explains which would replace newer text. Before moving edits that could carry
private notes or tags to another account, the form asks for confirmation. Escape keeps the original
account and edits. A saved recipe or event opens in the Suite itself, with another copy as the
second choice. The bookmark link opens the list.

**Remove bookmark** first keeps a complete copy in session storage. It deletes only the
version shown, using `If-Match`. **Undo** checks the folder's privacy and creates an empty file
at the same address with `If-None-Match: *`. It checks that the file itself is private and empty,
then restores the original document with `If-Match`. A failure leaves Undo available.

The Tags field offers the person's own tags, most used first, from the bookmarks that check has
read. They are in session storage only and go when the account signs out.

Closing the toolbar popup while typing can happen with a single click. For a verified account,
the extension keeps a recovery copy of edited fields in browser session memory. Reopen the
popup or side panel and choose **Continue saving** or **Discard**. A draft stays out of view
while its original window is open. Each window has its own copy, identified by Chrome's document ID.
If the copy cannot be kept, the form says to keep it open. No draft triggers a pod write.

**Undo** deletes the new resource with `If-Match`, so one that has changed since is left alone, and
leads back to the same form with its edits. When the account's session has ended, the form keeps
what was typed and offers **Sign in and save**.

The toolbar popup closes when the provider's window opens, so the worker follows the sign-in
(`sign-in-progress.ts`). A sign-in from the popup says which page it will go on to save, and then
opens the save window for it; the person can untick that. After **Sign in and save** the window has
what was typed. With nothing to save, the popup opens to say who is signed in. If the sign-in fails
or is closed, the next popup says why and keeps the address and the half-filled form. While it is
under way, the popup offers **Show window** and **Cancel**. A kept form belongs to its original
WebID. Signing in to a different account leaves that form waiting and hides the page title.
Each **Continue saving** or **Discard** applies to the draft that was shown. An interrupted edit keeps
the original bookmark version. A form that stays open resumes the save only when the worker
confirms the same WebID. Chrome keeps these drafts in memory in session storage. Signing out or
removing an account clears its drafts in storage and in open forms.

The form always says who can see the save. A calendar may be shared, so its readers are read from
the pod when the form opens and again at the save. This checks the calendar, its events folder
and the rules a new event would inherit. Saving stops if those rules are unclear or more people
can see the event than the form said. The form can preselect a private calendar. For any
other calendar the person must choose. When the audience grows or the chosen calendar disappears,
the form waits for a new decision. Creating "My calendar" requires a complete, empty list.

When a write leaves without a usable answer, or the worker stops, the form says that the save can't
be confirmed and looks in the pod before offering to save again.

While offline, an account whose token expires can still be selected in the extension's own save
form. Websites get no expired credentials or identity from that session. When the connection
returns, the worker retries renewal. A refusal ends the session even if the connection drops
as the reply arrives or the requesting tab closes. The worker records pending sign-outs by
profile ID so it can finish them on wake if storage was interrupted. The same guard applies
when the first database write during sign-out or account removal fails. In that case removal
still reports an error and can be retried. Signing in again after expiry can resume the person's work.

When nothing left the computer, because it is offline or the pod gave no answer before any write,
the save is kept in `chrome.storage.local` and sent when the connection returns, the extension next
runs, or the popup, side panel or save window opens. All three list what is waiting, where each
page can be saved now or removed.

- At most 50 pages and 1 MB for each account, 200 KB a page. Past that the form says there is no
  room and keeps nothing. The same page saved twice waits once, with the later edits.
- A page is sent only with the account it was saved with. It is deleted when that account signs out
  or is removed. If browser storage fails, the worker hides that account's unfinished saves and
  retries cleanup on wake. If the session ends by itself they stay, under "Sign in to save these".
- One page is sent at a time. An existing copy waits for a decision. After a lost reply, the
  worker checks that the saved copy has the person's edits before removing it from the queue.
- An event goes only to the calendar it was saved to, and only while no more people can see it than
  the form said. Copies for two calendars wait separately. An event keeps its moment if the computer
  changes time zone.
- A refusal, such as a full pod, stays in the list with its reason and is not tried again by itself.

While the form is open, the worker finds the pod, checks the folder and its readers and, for
events, lists the calendars. `recent.ts` keeps up to 96 answers totalling at most 4 MB in memory
for up to 60 seconds, per account and sign-in key. A write clears what it may have changed.
A failed save, sign-out or worker restart clears the cache.

For bookmarks, the earlier access check can only authorise an empty file. Before sending any
text the worker checks the file and folder again in parallel. It also checks the chosen calendar's
readers at save time. For recipes it checks the folder before even making the empty file.

Listing the bookmark or recipe folder in the person's Type Index happens after the form says that
the page is saved, because it only helps other apps find the folder. It gets 25 seconds, less than
the 30 Chrome gives an idle worker. If it fails or is cut short the save stands, **Undo** still
works, and the next save of that kind tries again. A first calendar is still listed before its event
is saved.

`test/save-recent.test.ts` measures batches of network replies between pressing Save and getting
the result. It finishes the form's initial reads before counting. The local pod fixture takes
5 rounds for a first bookmark, 6 for a recipe and 17 for an event that creates the first calendar.
The next saves take 3, 4 and 2 rounds respectively. If Save comes before any form reads, a first
bookmark and a first recipe each take 6 rounds. Events wait for the calendar list.
`e2e/tests/save.spec.ts` also reports elapsed time in Chromium against the local server. Only the
round counts have test limits. To print the counts locally, run
`EXTENSION_SAVE_ROUNDS=1 pnpm exec vitest run --maxWorkers=1 --coverage.enabled=false --reporter=verbose --silent=false test/save-recent.test.ts`.

How it stays safe (`src/background/save/`):

- `extract.ts` reads the page once, in the isolated world, when the person asks. It takes the
  description, the selection and at most 20 JSON-LD blocks (200 KB each, 500 KB together).
  It changes nothing in the page and sends it nothing, so a page cannot start a save or
  see one.
- `details.ts` treats all of that as hostile text: bounded, stripped of control and
  direction-override characters, never rendered as HTML, never fetched.
- `queue.ts` keeps and sends the saves that wait for a connection.
- `edit.ts` changes, removes and restores only files directly in the account's `bookmarks/` folder
  that hold a bookmark, whatever address a message names.
- `address.ts` accepts only http(s) addresses without a user name or password. It drops
  campaign parameters (`utm_*`, `gclid`, `fbclid` and similar) and `#:~:text=`, nothing else.
- `worker.ts` accepts messages only from the popup, side panel and save window, in a top frame,
  as attested by Chrome. `library.ts` checks every field again before writing, create-only.
- `pod.ts` sends requests through `core/authenticated-fetch.ts`, to the account's own pod
  origins plus the storage its profile lists, never the token endpoint or cleartext.

Chrome hides its own pages, the web store and other extensions from extensions, so those cannot
be saved. PDFs and pages that refuse the reader can still be saved as a bookmark.

## Architecture

Four contexts, with the access token held in exactly one of them (the service worker):

```
 Page (MAIN world)          Content script (ISOLATED)        Service worker (background)
   window.solid     ⇄          content-script.ts      ⇄            service-worker.ts
   inject.ts          postMessage                 chrome.runtime    ├─ auth-flow.ts (auth-code + PKCE + DPoP)
   (no credential)    (trust boundary:            (sole token       ├─ core/authenticated-fetch.ts (the boundary)
                       stamps real origin)          holder)         ├─ core/dpop.ts (RFC 9449 proofs, Web Crypto)
                                                                     ├─ core/origin-policy.ts (fail-closed gate)
   Popup = the account UI (@jeswr/solid-elements) ⇄ chrome.runtime  ├─ core/profile-store.ts + profile-db.ts (IndexedDB)
                                                                     └─ action-icon.ts (avatar toolbar icon)
```

- **The page never sees a credential.** `window.solid` (MAIN world) can only `postMessage`
  to the content script, which relays to the worker. The page gets back the WebID and
  proxied `Response`s — never the access or refresh token.
- **The service worker is the sole token holder.** Each profile's tokens and DPoP keypair
  live together in the worker's IndexedDB (`core/profile-store.ts`, `profile-db.ts`), with
  the private key held as a **non-extractable** `CryptoKey` — neither is reachable from any web page, satisfying
  the suite's "DPoP refresh token in non-page-reachable secure storage" invariant, and the
  private key additionally cannot be exported to JWK by ANY code (not even a compromised
  extension context — `crypto.subtle.exportKey` on it always rejects).
- **Every proxied pod read/write is gated before cache access or egress.** The worker
  cross-checks the content script's origin stamp against Chrome's sender, then checks
  origin grants and, for class-only origins, the pinned targets, modes, and expiry.
  Ungranted pages have no `webId` or `fetch` property.

### The credential boundary (security heart)

Because any page can send proxy messages, the worker must never hand a foreign
origin the user's token. `core/origin-policy.ts` + `core/authenticated-fetch.ts` enforce,
fail-closed:

- The token is attached **only** to a target origin in the allowed set (the WebID's origin ∪
  the issuer's origin ∪ user-configured pod origins), after the requesting app passes its
  access gate. An explicit `solid.fetch` from an ungranted origin returns 403 before any
  cache read or pod egress. Foreign targets are allowed only on the requesting app's own
  origin, without the Solid token; unrelated third-party targets return 403.
- **Cleartext guard:** the token never rides over `http:` (loopback excepted, for dev CSS).
- The resource token is never attached to the issuer's `/token` endpoint.
- Page-supplied `Authorization` / `DPoP` headers are **stripped** (no header injection).
- DPoP proofs follow RFC 9449 §4.2 (the same proof shape as
  [`@jeswr/solid-dpop`](https://github.com/jeswr/solid-dpop), reimplemented on Web Crypto
  because a service worker has no `node:crypto`), with the §8 `use_dpop_nonce` single retry.

These invariants are pinned by an adversarial unit suite (`test/`), including a
WebID/origin-mismatch test that genuinely fails without the guard.

## `window.solid`

```ts
// Ungranted origins receive login(), requestAccess(), and disconnect().
// These additional properties become available after explicit origin consent.
interface SolidExtension {
  readonly webId: string | null;
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
  setClientId(clientId: string): void;          // declare this origin's Client ID Document
  login(webId: string): Promise<void>;
  logout(): Promise<void>;
  requestAccess(request: AccessRequestArgs): Promise<{ ok: boolean; grants: SolidGrant[] }>;
  listGrants(): Promise<SolidGrant[]>;
  revokeGrant(grantId: string): Promise<boolean>;
  disconnect(): Promise<boolean>;             // also available without a grant
  resolveClass(classIRI: string): Promise<{
    shape: string | null;
    targets: Array<{ url: string; kind: 'instance' | 'container' }>;
  }>;
}

interface AccessRequestArgs {
  readonly classes: readonly string[];
  readonly modes: readonly string[]; // read, append, write (case-insensitive)
  readonly purpose?: string;
  readonly duration?: string;       // required at runtime: positive ISO-8601, e.g. P30D
}

interface SolidGrant {
  readonly grantId: string;
  readonly dataClass: string;
  readonly modes: readonly string[];
  readonly purpose: string | null;
  readonly expiresAt: number;        // epoch milliseconds
  readonly targets: ReadonlyArray<{ url: string; kind: 'instance' | 'container' }>;
}
```

Presence can also be detected using the `solid-extension:ready` event or the sticky
`<html data-solid-extension="1">` marker. These carry no identity. The best-effort
`fetch` patch is registered only on granted origins; other pages retain native fetch.
Requests the worker does not authorize fall back to the page's captured native fetch
with normal CORS behavior.
Explicit `solid.fetch` calls retain the worker's denial response.

Both fetch APIs accept `Request` inputs and text, `ArrayBuffer`, typed-array/DataView,
Blob/File, and `URLSearchParams` bodies. Binary requests and responses preserve their
bytes through the bridge. Each request or response body is limited to 25 MiB raw.
Explicit `solid.fetch` rejects FormData and ReadableStream bodies; the global fetch
patch leaves those bodies on native fetch.

## Auth + session

- **Sign-in by provider:** the form (`src/popup/sign-in-form.ts`) offers the Suite's providers
  (`@jeswr/pod-auth/directory`) or takes a provider or account address. With only a provider,
  the ID token names the account. `verifyClaimedAccount` (`src/background/sign-in-address.ts`)
  then reads that account's own profile and stops unless it lists the provider in
  `solid:oidcIssuer`, before any session is stored. Otherwise any site could sign someone in
  as an account it does not run. Providers, their endpoints and the account must use https,
  except on this computer. `SOLID_SIGN_IN` is accepted only from extension contexts; a page's
  `solid.login()` still names an account.
- **Login:** Solid-OIDC **authorization-code + PKCE + DPoP**, driven by
  `chrome.identity.launchWebAuthFlow` (a service worker has no `window`). The WebID's
  `solid:oidcIssuer` is resolved by **proper RDF parsing** (N3.js, not regex). The extension's
  own Solid-OIDC **Client Identifier Document** is generated from
  `src/background/client-id-template.ts` and the manifest's public key into
  `public/clientid.jsonld` before builds (Node 24 required). The document's `client_id` is
  `https://jeswr.github.io/solid-browser-extension/clientid.jsonld`, its redirect is
  `https://bicabcdahgfbkgmlidjpmiadmjlppikk.chromiumapp.org/`, and its auth method is `none`.
  The build rejects a missing or mismatched public key; the dispatcher-supplied key can be
  imported with `EXT_PUBKEY=/path/to/extension-pubkey.b64 pnpm run generate:client-id`.
  The public key belongs in `manifest.key`; the extension signing private key stays with Jesse.
  A page may still declare its own Client ID Document via `solid.setClientId(...)`.
- **Profiles:** `ProfileStore` supports up to eight distinct WebIDs. Each profile has its own
  access/refresh token set, non-extractable DPoP keypair and pod settings, persisted
  atomically in IndexedDB under the profile id. Explicit origin grants bind those profile IDs
  in worker-owned `chrome.storage.local`. The current single session migrates to profile
  `1`, keeping its matching key. A missing/mismatched key retains the display entry and requires
  re-login. Legacy token/key storage is cleared only after migration commits.
- **Default and restore:** the default profile supplies the account surface. Each origin
  grant binds one profile independently of that default. Requests capture the bound profile's
  id; a default switch cannot substitute another profile's credentials mid-request. Refresh
  is single-flight per profile, reuses its persisted key, and commits rotated tokens before use. Reopening the worker restores from IndexedDB.
- **Removal and logout:** removing a profile revokes its grants, cancels pending replica fetches,
  finishes local replica commits, purges its WebID's replica slices and deletes its credentials.
  Interrupted removal resumes on worker wake. Logout signs out only the default profile, retaining its display entry; other
  profiles keep their own sessions. One default exists whenever the store is nonempty.

The popup and side panel share a profile switcher: list accounts with photos or initials,
add an account through sign-in, rename, remove with confirmation, and choose the default.
Adding keeps the existing default. Signed-out entries offer re-login; all eight slots stay
visible at capacity. Native controls support Tab, Enter and Space; arrows move between the
same action on adjacent profiles, Escape cancels edits, and results/errors are announced.
Removal revokes that profile's app access and clears its local replica while keeping its pod.

The worker API accepts the following messages **only from browser-attested extension contexts**, returning display-only
`{ ok, profiles, defaultProfileId }` or `{ error }` (never tokens or key objects):

| Message | Fields |
|---|---|
| `SOLID_PROFILES_LIST` | none |
| `SOLID_PROFILE_ADD` | `address`, a provider or an account address (interactive login; keeps the existing default unless a website added it) |
| `SOLID_PROFILE_RENAME` | `profileId`, `label` |
| `SOLID_PROFILE_REMOVE` | `profileId` |
| `SOLID_PROFILE_SET_DEFAULT` | `profileId` |

A `SOLID_LOGIN` or `SOLID_SIGN_IN` from the popup or side panel selects the logged-in profile as
default. `window.solid.login()` from a page needs a user action, is limited to three requests per
site per minute, and first opens an extension window (`src/login/`) naming the site and the full
account address. Nothing is fetched until the user continues, and the page gets the same message
for every later failure. It never changes an existing default the person chose: a new account is
marked `addedByPage`, the save form never preselects it, and the person's next own account replaces
it as the default. The mark goes when the person signs in to that account from the extension or
sets it as the default.

Account addresses and provider endpoints must use `https:` (or loopback `http:`). An account is
stored only when the ID token is signed with the provider's published keys, is current, and names
this client and this sign-in's nonce. When the sign-in started from an account, the token must name
exactly that account and the provider comes from its profile. When it started from a provider, the
profile of the account in the token is fetched and must list that provider.

The provider's answer must also name that provider in `iss` (RFC 9207) before its code is sent to
the token endpoint. An answer with another `iss` is always refused, and one without `iss` is refused
unless the issuer is on the built-in list in `src/background/core/authorization-response.ts`. That
list is empty: Community Solid Server, and Node Solid Server with `@solid/oidc-op` 0.12.1 or later,
send `iss`; no provider has been confirmed to need an entry. Each sign-in request gets 15 seconds
to finish, and sign-ins don't wait for each other. Re-login updates
only the same WebID. Removing the default selects the oldest survivor the person added, if any; an empty store has no
default. Per-origin bindings and the consent profile picker are implemented. `requestAccess`
requires a click, opens extension-owned consent, and shows the selected profile's pinned class targets.
Approved class grants nest under `{origin, profileId, scope: {pods, classes}, createdAt, expiresAt}`.
Every request rechecks the parent and its class constraints. Revocation/expiry unregisters
the origin's patch, clears page capabilities and denies captured functions on their next call.
Legacy implicit grants require fresh consent. The trusted grants-manager worker seam is
documented in [manifest permissions](docs/manifest-permissions.md). The side panel's
**Sites with access** view (`src/sidepanel/grants-view.ts`) uses it to list each site with
its bound account, show its access details, shorten its expiry, change its account and revoke it.

The trusted `clientIdMode` setting is stored as `solid:client-id-mode` in
`chrome.storage.local`. It accepts `document` or `dcr` and defaults to `dcr`. `dcr` uses
dynamic client registration without probing the hosted document. `document` uses the
published URL and fails sign-in if the document cannot be fetched or does not
self-reference; it never silently registers a different client. Malformed settings fail
closed. A page-declared Client ID Document keeps precedence in either mode.
It is under **Advanced** on the settings page.

The settings page also holds what every save starts with (whether to offer recipes and events,
and tags to add) and shows the keyboard shortcut, which Chrome lets people change. The client
setting is changed on the extension's **settings page** (`src/options/`, the manifest's
`options_ui`). Open it with the **Settings** button at the foot of the popup or side panel,
or from the extension's entry on `chrome://extensions`. Only that page can change the mode:
the worker accepts `SOLID_SETTINGS_GET`, `SOLID_SETTINGS_SET_CLIENT_ID_MODE` and
`SOLID_SETTINGS_SET_SAVE_DEFAULTS` only when
Chrome attests the settings document itself as the sender, so a web page, a content script,
another extension, and the popup, side panel and consent window are all refused. A change
applies to the next sign-in; accounts that are already signed in keep the client identity
they signed in with.

`document` mode fails sign-in until the hosted Client ID Document is published at the URL
above. No workflow in this repository publishes it yet (`.github/workflows/pages.yml` does
not), and where it is hosted is a maintainer decision because the URL is the OAuth client
identity. Until then keep the default, `dcr`.

## The pinned toolbar identity

The `chrome.action` icon is rendered (off-DOM, `OffscreenCanvas`) to the signed-in WebID's
**avatar** — the profile photo (circular crop) or coloured initials — with a green status
badge. The **popup** leads with saving the current page, then the account
(`@jeswr/solid-elements`' `jeswr-account-menu`), **Open my pod** (the Suite's file browser) and the
folded account list. Signed out, it shows only the sign-in form. It also has
`jeswr-theme-toggle`, a "restoring" state, and a **first-run pin nudge** (extensions can't self-pin). Light/dark themes the popup chrome and
the web components in lockstep via the app-shell OKLCH tokens. A **Settings** button at the
foot of the popup and the side panel opens the settings page (`chrome.runtime.openOptionsPage()`);
it is available signed in or out. **Sites with access** opens the side panel, where access is
listed and removed; when the site in the current tab has access, the popup names it with a
**Manage** button.

When a site asks for access and nobody is signed in, the extension opens a sign-in window and then
the usual consent window for the account that signed in. Closing either window refuses the site.

### The side panel (persistent surface)

For users who want the account UI to **stay open** as they browse (vs the ephemeral popup),
the extension also ships an MV3 **side panel** (`sidepanel/sidepanel.html`). It renders the
same account surface as the popup through the shared `mountAccountSurface()`
(`src/popup/account-surface.ts`) and the same save form (`src/save/save-form.ts`), which opens
when **Save this page** is pressed because the page behind the panel can change. Both surfaces
also share the profile controls. **Open it** by right-clicking the
toolbar icon → **"Open Solid side panel"**, or with **Sites with access** in the popup (a left-click still opens the quick popup; Chrome
ignores open-on-action-click while a `default_popup` is set, so both surfaces coexist via the
context-menu entry).

## Shared replica

Granted pod reads use the extension-owned replica: bytes in CacheStorage, metadata and
DPoP nonces in IndexedDB, keyed by WebID and grant scope. Cached reads revalidate against
the pod and remain subject to the access gate on every hit. Writes go through to the pod
synchronously; logout purges the replica before further serving. Offline write queues and
central WebSocket invalidation are follow-ups.

<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
## Per-data-class access management

After signing in through the extension, an app can request access from a click or keypress:

```js
document.querySelector('#share-contacts').addEventListener('click', async () => {
  const { ok, grants } = await window.solid.requestAccess({
    classes: ['https://schema.org/Person'],
    modes: ['read'],
    purpose: 'Display your contacts',
    duration: 'P30D',
  });
  if (!ok) return; // no classes approved

  const current = await window.solid.listGrants();
  const { shape, targets } = await window.solid.resolveClass(grants[0].dataClass);
  // Use solid.fetch within the grant's pinned targets. Later, to withdraw access:
  await window.solid.revokeGrant(grants[0].grantId);
});
```

- **`requestAccess`** opens a consent window in extension chrome showing the verified app
  origin, profile picker with account addresses, classes, modes, the site's stated purpose (one
  line, at most 200 characters), expiry, and resolved targets. It requires transient user
  activation and is limited to three admitted requests per origin per minute (best-effort
  in-memory throttle, reset on worker restart). At least one valid HTTP(S) class IRI and
  recognized mode are required. `duration` is optional in the TypeScript shape but mandatory
  at runtime: a positive ISO-8601 duration, capped at 365 days. Years/months use 365/30 days.
  Approval returns one grant per approved class; denying all returns `{ ok: false, grants: [] }`.
  Invalid requests, missing activation/session, or throttling reject the promise.
- **`listGrants`** returns only this origin's non-expired class grants for the bound profile's WebID;
  no live parent/session or an unverifiable origin yields `[]`. Summaries contain no WebID or credential.
- **`revokeGrant`** removes this origin's class grant and returns whether it was removed.
  Removal precedes replica-slice purging, so even a purge failure cannot keep access live.
  Cached bytes still covered by another live read grant of the same origin are retained.
  The parent origin binding is managed separately from its nested class records.
  Removal broadcasts a state update to this origin's tabs so apps can re-read the remaining grants.
- **`disconnect`** removes this origin's binding and every nested class grant, and purges their
  replica slices, just like revoking the origin in the side panel. It broadcasts a state update
  to this origin's tabs, removing `webId` and `fetch` from their stubs. It leaves other origins,
  the extension's signed-in account and its DPoP key untouched. No consent or user gesture is
  required. It returns `true` if a binding was removed, `false` if none existed (including a
  repeated call), and remains callable on an ungranted stub.
- **`resolveClass`** first walks the WebID's SAI registry set → data registries → data
  registrations, then its public/private Solid Type Indexes for `solid:forClass`. It merges
  index links from the profile, following authenticated `pim:preferencesFile` documents
  only when the profile lacks a usable NamedNode HTTP(S) `solid:privateTypeIndex`. It
  deduplicates container/instance targets by kind and URL on allowed pod origins.
  SAI registrations must be containers strictly inside their registry on the same origin.
  Their shape tree must match the class through the reviewed shipped table (currently
  `vcard:Individual` via ActivityPods' profile tree) or an explicit SHACL `sh:NodeShape` with
  `sh:targetClass`. Other ShEx-only trees do not match. SAI discovery is bounded to four
  registries, 64 registrations and 16 public tree/shape documents per resolution; the internal
  result reports truncation. One request-wide budget covers all requested classes and rungs:
  128 network document reads (including redirect hops and nonce retries), 10 seconds,
  three redirects per document, 1 MiB per streamed body and 50,000 quads per document.
  The deadline and request cancellation also cover session refresh, profile-queue waits and
  final authority lookups. RDF discovery uses linear deduplication and checks the deadline
  while traversing links and targets; parsed documents are reused within the request.
  Cancelled token writes abort their IndexedDB transaction. A completed refresh whose write
  was aborted is held only in worker memory, bound to its predecessor session, for the next
  live request to persist without redeeming the spent predecessor again. Losing the worker
  before that retry may require sign-in. If commit wins the abort race, the durable rotated
  chain is preserved for later requests; the cancelled request still fails and receives no
  refreshed session. Cancellation never triggers a rollback to a spent refresh token.
  Exhaustion preserves already discovered targets as unchecked and shows
  “Some data could not be checked” in consent. Documents are memoised within the request.
  The worker supplies a document-confined internal GET/HEAD capability, cancelled on session
  changes, revocation, or the requesting tab closing or leaving its origin. Every redirect hop
  must be explicitly confined and path-safe; opaque redirects are refused without follow probes.
  Internal bytes never enter the replica or page responses. Registry, preferences and private
  index reads use credentials only on authenticated pod origins; profile, tree/shape and public
  index reads omit credentials, including public indexes hosted on foreign origins.
  It requires a verified, granted origin and an active session. Class-only origins can
  resolve only classes they currently hold beneath their parent origin grant.
  Candidate containers are sampled through the same private read capability: up to eight RDF
  direct members, newest `dcterms:modified` first, skipping non-RDF responses. Instances are
  checked directly. Positive `rdf:type` evidence for the requested class is required; every
  focus node must validate against the exact discovered C3 shape. When the SAI rung supplies
  no shape, the check uses the shape shipped in the extension for that class, if there is one:
  a projection of the federation sector SHACL (`packages/solid-federation-vocab/sectors`),
  currently for `media:PlaybackEvent` only (`health:Observation` is held back because Home's
  manual form and the health diary write it without the sector MUSTs). The projection keeps only the
  MUST constraints one sampled document can decide. It is regenerated with
  `node scripts/generate-class-shapes.ts` into `src/background/core/class-shapes.generated.json`
  and pinned by a drift test (`test/class-shapes.test.ts`), which also checks that each shape
  compiles with no unsupported constraint. `test/class-shapes-writers.test.ts` runs the suite's
  real writers of each shipped class through the check. All typed nodes of a sampled document
  are judged together, so one node that breaks a MUST fails that whole member. A class with neither shape gets the type-only
  check. The bounded built-in validator supports targetClass, property
  paths (one IRI or inverse IRI), class, datatype, nodeKind, minCount, maxCount, in and hasValue.
  Unsupported or malformed constraints make a sample incomplete. All passing samples mark
  a target `conforms`; a mix of passing and failing samples marks it `mixed`; complete samples
  with no pass drop it. Empty/non-RDF-only, unreadable or incomplete samples stay `unchecked`.
  Deadline or budget exhaustion retains the original candidates as unchecked. No sampled
  bytes enter the replica, extension storage or page responses. `shape` is the check's SHACL
  shape IRI, or `null` for the type-only fallback. Provenance stays internal; persisted grants and
  page-visible targets still contain only URLs and kinds. The consent window groups each
  class's targets by the rung that found them (`src/consent/consent.ts`).
  An unknown/unreachable class resolves to an empty target set.

Storage-wide apps can request the built-in class
`http://www.w3.org/ns/pim/space#Storage` alongside any other classes. It resolves directly
to the WebID subject's `pim:storage` roots in the profile, without reading Type Indexes.
Only HTTP(S) container URLs (ending in `/` after normalization) on allowed pod origins
are included. Each root is pinned as a container covering itself and all its descendants;
no storage roots means no access. For example:

```js
await window.solid.requestAccess({
  classes: ['http://www.w3.org/ns/pim/space#Storage'],
  modes: ['read', 'write'],
  purpose: 'Manage your pod files',
  duration: 'P30D',
}); // Call from a click or keypress, as above.
```

Consent labels this class **Full access to your pod**, displays every resolved storage URL,
and warns “This site can read and change everything in this pod” (or “This site can read
everything in this pod” for read-only requests). It starts unchecked, including after an
account change, and requires the person's selection and Share click. Sites with access
lists the same label and storage URLs. Modes, expiry, origin/profile binding, revocation,
and replica purging use the same class-grant enforcement as other classes.

Class-only origins are confined to the targets pinned at consent, the granted modes, and
expiry, including on cache hits. Instances cover an exact resource path; containers cover
their path and descendants. GET/HEAD require `read`, POST requires `append`, and
PUT/PATCH/DELETE require `write`; `write` also satisfies `append`, but does not imply `read`.
Empty target sets authorize nothing. Re-resolution does not widen an existing grant.
`purpose` is an audit/display value, not an enforced usage restriction. Login,
`setClientId` and credential origins confer no implicit access. The origin parent and its
nested class scopes are both required. Changing the default profile does not rebind apps;
changing an origin's profile clears its old pod/class scope before fresh consent.

## Fill forms from your profile

While you are signed in, on a recognised contact or address form, click the small **Fill from pod** field button,
activate it with Enter/Space, or right-click a recognised field and choose **Fill from pod**.
An extension-owned preview shows the requesting site, profile picker, and the exact values
from your profile and linked address book. Check **Contact details** and/or **Address**, then
choose **Fill**. **Remember for this site** preselects those categories on later visits.
Clear it and choose **Fill** to forget that site's preference for the selected account.
The preview still appears every time. Cancelling or closing it leaves the form untouched.
Each review has a unique nonce. Before saving or clearing a preference and before
returning values, the worker uses the browser's document ID to ask the original
content script to echo that nonce. A missing ID, a reload, a back/forward cache restore,
navigation to a new document or a worker restart requires a fresh review. A URL change
within the same document can keep the review open. Profile and address-book discovery
has a 30-second loading timeout. Review has a 24-hour safety cap. The extension never
fills on page load or submits a form.

**Where the address comes from.** Contact details always come from your profile and linked
address book. Address does too, unless a storage your profile declares holds a personal
knowledge graph at `private/pkg/` (the `@jeswr/pkg-memory` layout, one fact per
`private/pkg/mcp/<uuid>.trig`). Then the address comes *only* from that graph, and only
from a fact that is definitely true and Current by pkg-memory's belief rules: not
retracted, superseded, historical, invalidated or contradicted; recorded as `Documented`,
or as `SelfReportedExplicit` / `DocumentedViaSummary` with no unresolved contradiction.
Hedged, third-party, inferred and merely mentioned facts are never used. Form-fill adds
one rule of its own: an address outside its `schema:validFrom`..`validThrough` period, or
with a bound it cannot read, is not used.

*What is read.* To decide which address is current, the worker fetches and parses **every**
fact resource in the store, whatever it is about (contact, preferences, health, finance),
because any of them may retract or replace an address. Only the chosen address is used.
The rest is discarded when the read ends: nothing is cached, shown, or sent anywhere, and
nothing reaches a page except the values you approve in the preview.

*Discovery and its limit.* The store is looked for under each `pim:storage` the public
profile gives for your account, on one of the profile's pod origins (at most four; a
malformed value is ignored). A profile that declares no storage is not probed, so a
knowledge graph on such a pod is not found and the profile address is used. Declare the
storage in the profile to have the graph honoured.

*Several current addresses.* More than one address can qualify at once, for example a work
address beside a home one, or a new address recorded without a link retiring the old one.
All of them are definite and Current, and pkg-memory does not rank them, so the extension
takes one whole and shows it in the preview: an address marked `vcard:Home` first, because
that flag is the only statement about which one is your residence; then the most recently
published fact; then the lowest nanopublication IRI. Home outranks recency: publication
time says when a fact was written to the store, not when you moved.

*When no address is offered.* If the graph exists but has no qualifying address, the
Address category is empty. The extension does not fall back to the profile address, which
may be the one a fact was retracted to replace. The same happens, and the preview says so,
when the graph cannot be checked completely:

- it could not be fully read: any answer for `private/pkg/` other than a plain 404 or 410
  (403 and 401 mean "may not read", not "does not exist"), a network error, a redirect, an
  unexpected media type, malformed data, or more than four declared storages;
- it is over budget: more than 512 facts, 4 MiB, 200,000 quads or 10 seconds across the
  graph. Bodies are cut off at the byte budget while downloading and the deadline aborts
  requests in flight.

Only a non-redirected 404 or 410 on `private/pkg/` means there is no graph, and then the
profile address is used as before.

*Not applied.* The store's ODRL policy (`private/pkg/mcp-policy.ttl`) and its personal-data
categories are not consulted. They govern what MCP clients may read; form-fill acts as the
owner's own agent, behind per-site consent and a preview of every value.

The reader (`src/background/core/formfill-pkg.ts`) is a small vendored copy of the
pkg-memory rules, pinned to the real package by `test/formfill-pkg-drift.test.ts`. It
checks only the fields those rules read; unlike the store it does not reject a resource
for an extra, unlinked named graph.

Form-fill consent is independent of app/API consent. Ordinary sites can use it without
calling `window.solid`; it never enables that API or discloses your profile identifier.
The worker stores only `{origin, profileId, categories, createdAt, expiresAt?}` in the separate
`solid:formfill-grants` table. Switching the default profile does not rebind remembered sites.
Removing or signing out of a profile clears its form-fill grants and cancels pending fills.

Only HTTPS pages (plus loopback HTTP for development) and frames with the top page's origin
are eligible. The extension must also be able to inspect every intervening frame.
Passwords, payment fields, one-time codes, `autocomplete=off`, hidden and
uneditable controls are refused. Fields inside **open shadow roots** are detected, up to eight
nested roots deep; a closed root is never entered. The content script re-checks every refusal
rule at write time, so a field hidden or swapped while the preview was open is not
written. It preserves existing/user-entered values and emits native input/change events.

### Hidden fields

The extension checks the layout of a field and its ancestors before offering or filling
it. A field outside the current viewport can qualify if scrolling the page or its
container can bring it into view. The checks in `src/content/formfill/visibility.ts`
exclude fields with any of these conditions.

- `hidden`, `inert`, `display: none`, `visibility: hidden` or skipped by `content-visibility`;
- transparent: the product of `opacity` and `filter: opacity()` along its ancestors is
  under 0.1, or a `filter` holds anything the rule cannot read as harmless (`url()`
  included);
- masked: any `mask`, `mask-image`, `-webkit-mask-image` or `-webkit-mask-box-image` other
  than `none`;
- turned away: `backface-visibility: hidden` together with any 3D transform (`transform`,
  `rotate`, `scale`, `translate`);
- too small: less than 8 by 8 pixels left showing, after `overflow`, `clip-path`, `clip`,
  paint containment (`contain`, `content-visibility: auto`) and a zero-size `<svg>` have
  cut it. A `clip-path` other than `inset()` is refused outright;
- out of reach: placed where no scrolling brings it into view, counting a page or axis
  that cannot be scrolled (`overflow: hidden` on the root or the body);
- inside a same-origin frame that fails any of the above, at any depth.

Only controls already found eligible before the gesture can be selected. A context menu
selects fields once, when it opens. Moving focus cannot redirect the fill. The extension
keeps the original controls and checks their field types, form ownership, document and
shadow tree. A replacement with the same ID gets nothing. A field that drops out of
an eligibility scan during review needs another review.

After approval the extension checks the whole selection, then checks each field's
visibility again immediately before setting its value. Changing one value can change
another field's layout through CSS. A newly revealed field stays excluded, and a newly
hidden field is skipped. The extension sends `input` and `change` events after all writes.

**Visibility limits.** Browser layout checks cannot establish what a person actually
saw. An opaque overlay, matching text and background colours or a strong blur can hide
a field that passes these checks. Each document and its containing frame are checked
separately. Partial clipping, scaling and opacity across frames can leave fewer visible
pixels than those checks indicate. Style changes between observations can also escape
detection, including changes that hide the field before every paint.

A text input marked `autocomplete="country"` receives the ISO 3166-1 alpha-2 code (for
example `GB`), as the HTML standard defines that token, or nothing when the stored country
cannot be coded. `country-name` receives the name, and a `<select>` is matched against its
options by code or name.
`address-line3` requires a street stored on several lines. For `tel` the preview offers
the whole number. A stated calling code such as `(+44)` also supplies `+44` for
`tel-country-code`. The extension offers `tel-national` for a stored national number or
the national part of a `+1` number. Eleven-digit UK numbers with area codes `0114` through
`0118` keep their national formatting. A separate `011` prefix, other ambiguous `011`
numbers and numbers beginning with `00` stay whole.
Other well-formed tokens the stored data cannot supply exactly (for example
`additional-name` or `tel-extension`) stay unfilled. Values live only in the
worker/preview and the approved form controls; they are not cached in page storage.
Public profile reads omit credentials; linked private address-book documents use the bound
profile's authenticated fetch, restricted to its pod origins with redirects refused.

The [address](test-site/address-form.html) and [telephone](test-site/phone-form.html)
fixtures use private records from the seeded local pods. The browser tests cover
approval, denial, account selection, open and closed shadow roots, navigation during
review, field replacement, scrolling and frame visibility.

## Share a site's sign-in with your agent

This feature is only in the build that `pnpm run build:agent` writes to `dist-agent/`. The default
build and the store packages leave it out, because it needs `nativeMessaging` and optional
`cookies` access.

Sign in to the site in your normal browser, using its passkey, SSO or 2FA flow. Open the
extension popup on that site's signed-in page, choose a **Vault profile** and **Persona for
this site**, and click **Review sign-in sharing**. For sharing, the popup checks existing Chrome
site access before contacting the native host and again on review. If Chrome withholds access
("On click" or "On specific sites"), sharing refuses without requesting permission or sending
a native message. Allow the extension on this site from Chrome's own extension menu first,
then try again. Capture never requests or removes a host origin.
The extension uses optional `cookies` access only during an active capture. Whenever no
lease is acquiring cookies, confirming or sending, a present grant is removed and its absence
verified. This runs at every worker start (including after a browser restart), on
`runtime.onStartup`, `runtime.onInstalled` and idle `permissions.onAdded` events. Cleanup does
not depend on a marker or on who acquired the permission. Popup loads and Review also check
for unexpected access before sharing, independently of site validation.
During removal the popup shows **Cleaning up a previous sharing**. If automatic removal or
verification fails, the warning and **Remove cookie access** button stay visible, including
on invalid pages and withheld sites. Sharing stays blocked until a retry verifies absence;
Chrome's extension settings can also remove the permission. The button is a retry for failed
automatic cleanup. Each capture starts without cookie permission.
The service worker owns one capture lease across all popups, from Review until cleanup.
A second popup receives **Another sharing is in progress** and cannot start another capture.
Review checks the current active tab and existing host access before
enabling **Allow cookies and review**. Click that button to request only optional `cookies`
inside the popup's click gesture. The worker checks the tab and host access again after the
prompt before contacting `beginLogin`, then shows the site, cookie count and destination persona.
`beginLogin` clears any saved session for that site and persona, even if you cancel the review.
Every popup posts `requesting` with its lease ID before calling Chrome. A `requesting`
from an expired, invalidated, unknown or second acquisition contests the admitted lease:
the worker immediately revokes cookies, fails sharing with **Another sharing started. Try again.**,
and runs cleanup with the sixty-second abandoned-prompt fence. A foreign request received
while idle also starts this fence. The deadline is kept in session storage, so a restarted
worker waits only for the rest of it. Every foreign request gets sixty seconds from when the
worker observes it, including requests received near the end of an existing fence. Admission
waits for every deadline and verified cookie absence, so a later request cannot inherit an
older prompt's nearly expired fence. While contested, sharing reads no cookies and sends no
native requests. A grant is accepted only after one quiet second
following the latest cookie `onAdded` event or request settlement, without foreign `requesting`.
The contest latch is checked again immediately before cookie reads and native dispatch.
Tab activation, navigation of the lease tab, window focus changes and permission changes
invalidate the armed button; Review must validate the site again before another request.
The permission click uses the latest worker-pushed authorization synchronously to preserve
Chrome's gesture requirement. A positive armed acknowledgement for the current lease must arrive
within ten seconds of Review; otherwise the popup disarms locally and refuses late armed pushes.
Once armed, the worker-issued two-minute lease deadline also applies locally.
In a sub-second race Chrome may still show the cookies prompt after authorization changes,
but nothing is read or sent and the grant is removed.
Click **Share this sign-in with my agent** to confirm. The worker verifies this lease's cookie
grant and the current tab and host access again, reads a fresh exact-origin snapshot, and
sends it only if it holds the same cookies as the review: every field counts, except when a
lasting cookie ends. The page must also be the reviewed one and not be loading. From confirmation through native dispatch,
any tab activation, lease-tab URL change, window focus change or permission change latches the
lease invalid, even if the original tab or access is restored. Every pending step checks that
latch when it resumes, and dispatch checks it immediately before sending. Nothing is sent to the page.

Cookie access lasts only for this exclusive review/confirmation lease, which expires after
two minutes. The popup checks the worker-issued deadline locally, even if a disarm push is
delayed. An expired click is refused. Only one acquisition is admitted; a delayed foreign click
may still open Chrome's prompt, but its `requesting` contests sharing instead of lending its grant
to the admitted popup.
Success, failure, Cancel, timeout and popup port disconnect all enter worker-owned
cleanup: remove only `cookies`, verify absence, then release the lease. Host grants never
change. After a failed or cancelled sharing, Review can start again as soon as the absence is
verified. Cancel marks the lease cancelled immediately; permission removal, absence verification
and marker writes retain the lease and mutex through a bounded cleanup attempt. Other
popups show **Finishing the previous sharing** meanwhile. A late step cannot resume sharing
after cancellation. Once the sign-in is on its way to the vault, Cancel is
disabled, because only the vault knows the outcome. If the vault or the worker goes away then, the
popup says that the sign-in may have been shared. A cancelled permission prompt waits for its result only
until disconnect or lease timeout. If the popup disconnects or the lease expires while the
prompt is unsettled, the worker takes over in an orphaned cleanup state: it immediately removes
`cookies` and verifies absence, then keeps the lease fence for sixty seconds from that event.
Every cookie grant arriving during this window is removed immediately, bypassing the queue;
these idempotent removals cannot read cookies, send native messages or request host access.
The same independent revocation path handles grants outside an admitted, uncontested lease,
startup recovery, contests and explicit removal retries. Storage marker writes never delay
the removal itself. While revocation is in flight, sharing admits no capture, reads no cookies
and sends no native requests.
A second popup shows **Finishing the previous sharing**, with the warning and enabled
**Remove cookie access** retry button if removal fails. Cleanup is tracked in one collection
keyed by lease ID. Every removal or verification wait is bounded to ten seconds; joining
pending revocations and the final removal-and-verification share one ten-second deadline after
the fence. Every cleanup or fence completion drains all expired fences. A timeout or failure
enters recovery with the warning and enabled **Remove cookie access** button instead of
**Finishing the previous sharing**. Late settlements of timed-out operations are ignored.
A successful button retry or automatic retry clears the warning and releases expired admission
fences; an unexpired sixty-second fence still runs to its deadline.
The failed entry blocks admission until cleanup succeeds. New captures require an empty
cleanup collection and verified absence. Settlement reports after abandonment are ignored. Grants
arriving after the window are removed by the global startup/onAdded rule.
Cleanup results belong to each lease: a failed earlier removal never skips a newer lease's
cleanup. Cancellation can interrupt non-mutating checks; failed or timed-out cleanup keeps
admission fenced until a successful bounded retry verifies absence.
A question whether cookie access is there gets two seconds; without an answer it is removed.
Every other browser API wait in the queue uses the same ten-second timeout helper, including tab
and focused-window lookups, permission checks, storage and native host setup/replies. A hung
operation fails closed and releases the queue with an error or actionable recovery warning.
Disconnecting a popup cancels its pending queue work. Late results cannot resume a timed-out
or disconnected operation.
Only a small display marker (`agentCaptureCleanup: true`) is stored in `chrome.storage.local`
while removal is in progress or has failed; it is cleared after verified absence. The worker also
keeps in `chrome.storage.session` until when an open cookie prompt may still be answered
(`agentCapturePrompt`). It is written before a popup may ask; if that fails, nobody may ask. The marker contains no cookie values and never
controls whether cleanup runs. An already dispatched Chrome prompt can still grant access
after its lease expires; its grant is removed because there is no current acquiring lease.
A replacement worker removes any surviving grant at start, even if session storage was cleared
or no marker exists.

Residual: messages on different popup ports can be delayed by more than the one-second quiet
period. Such a foreign `requesting` may arrive after grant acceptance. The global stateless
startup/onAdded removal rule and confirmation authorization latch remain the backstops;
this design does not eliminate that cross-port delay window.

Profiles/personas come from `@jeswr/agent-vault`, separately from the extension's Solid
accounts. Configure an account for the exact site in the agent's store first. Install the
pinned Chrome native host using the [vault setup instructions](../../packages/agent-vault/README.md#real-browser-sign-in-through-chrome-native-messaging).
The worker accepts this channel only from the actual popup, and retains the native port
for the vault's existing keep-alive scheduler after the popup closes. Sharing requires review
and explicit confirmation. No site cookie is stored in
extension storage, content scripts or the page bridge. Values are never rendered or logged.
Required Solid host permissions remain unchanged; optional cookie access is extension-wide
while held, so the exact-origin query and filtering remain necessary.
If cookie removal rejects or its absence cannot be confirmed, the popup shows a warning
alongside the review or sharing outcome and blocks further sharing until removal is verified.
Worker cleanup failure leaves a toolbar `!` badge and stays visible alongside the actual sharing
outcome. A surviving idle grant is automatically removed when the popup reopens; failed cleanup
keeps sharing blocked and the removal button available.

Hostile same-OS-user processes are outside the vault's threat model: they can read its
store/key or forge the public extension-ID caller argument. No code-signature checks or
independent browser-process authentication are performed, matching other local credential
tools without such checks. The native host refuses TTY stdin/stdout as launch hardening.
Every accepted capture marks its vault session `origin: "browser-capture"` and appends a
pending "New sign-in from browser" entry.

### New sign-ins for the agent

Use the extension and native host from the same revision. **New sign-ins for my agent** shows
up to 100 pending notices per page across configured sites and personas, newest first.
Use **Older sign-ins** and **Newer sign-ins** to move between pages. The list is available
regardless of the active site's Chrome access. If the vault cannot read every
account, the popup marks the list as incomplete and shows the notices it could read.
**This was me** removes the notice. **Refuse** also removes the saved session if it came from
that notice, for that site and persona. The agent checks the sign-in before each request and
stops the task when the sign-in ends. A request already sent may finish. Another persona
may still have the same sign-in. Sign out on the site too if you don't know the sign-in.
Sharing saves the site's cookies before you decide on the notice.

Exact-host cookies are supported by default; parent-domain cookies require a vetted vault
configuration and must pass public/private suffix checks. Sibling host-only cookies and
other sites never qualify. Cookie flags and expiry are preserved. Partitioned cookies,
incognito sessions, localStorage tokens and passkey keys are not exported. Cookies only
for another URL path are excluded; open the signed-in application page before sharing.
The site's SSO session can expire or require fresh authentication despite keep-alive.
When the vault reports it stale, sign in on the site and explicitly share again.

## Build & load the unpacked extension

```bash
pnpm install --frozen-lockfile                 # from the solid-sdk root; @jeswr deps are workspace:*
pnpm turbo run build --filter=@jeswr/app-extension # builds solid-elements, then webpack -> dist/
```

Then in Chrome or Edge (`edge://extensions`), version 140 or later:

1. Open `chrome://extensions`, toggle **Developer mode** (top-right).
2. **Load unpacked** → select `apps/extension/dist/`.
3. Pin it (puzzle-piece icon → pin) — the popup is the account menu.
4. Click the icon, choose your provider and sign in.

## Develop & test

```bash
pnpm run gate          # lint (biome) + typecheck (tsc) + test (vitest) + build (webpack)
pnpm run lint          # biome over src test e2e scripts
pnpm run typecheck      # tsc --noEmit
pnpm test              # vitest — mocked security-critical core, no server needed
pnpm run build         # webpack bundle to dist/
pnpm run test:e2e      # build + Playwright against a LOCAL Community Solid Server
```

The unit suite stubs `fetch` / `chrome.*` and needs no server. Its coverage gate
(`vitest.config.ts`) is per file and includes every module under `src/background/core`, plus
`src/shared/body-codec.ts`, `src/content/formfill` and `src/shared/formfill-values.ts`: each
must reach 100%, apart from seven files whose one unreachable branch is named beside its
measured threshold. A new core module is gated without a config change. The Playwright e2e suite
boots a **local** Community Solid Server (`e2e/setup`) and a local test site — **never** the
live deploy — and drives the real extension in headless Chromium. CI uses Node.js 24 and
runs the gate before the local-server e2e suite. See [e2e/README.md](e2e/README.md) for
setup and runner troubleshooting. The profile-switcher scenario uses two
seeded CSS accounts, keyboard controls, axe WCAG checks and screenshots of both surfaces
in light/dark themes. `surfaces-a11y.spec.ts` runs axe with colour contrast and reflow checks
on the popup and side panel sign-in forms, profile switcher and consent window at 375, 768
and 1280 pixels in both themes.

For focused browser checks after a build, set `EXTENSION_E2E_SIZES=1`. Run each project separately
to give the scenario a fresh local pod at each width.

```bash
for size in 1280-light 375-light; do
  EXTENSION_E2E_SIZES=1 pnpm exec playwright test --config e2e/playwright.config.ts \
    --project="$size" --workers=1 --trace off e2e/tests/save.spec.ts
done
```

The store screenshots and promotional pictures in `docs/store-listing/`, and the toolbar icons,
come from `e2e/tests/screenshots.spec.ts`, which uses the two seeded demo accounts and is skipped
in a normal run. To regenerate them after a change to the UI or to `src/icons/mark.svg`:

```bash
pnpm run build
CAPTURE_STORE_SCREENSHOTS=1 pnpm exec playwright test --config e2e/playwright.config.ts \
  --workers=1 --trace off screenshots.spec.ts
```

## What it costs an ordinary page

Every page gets the bridge and the stub: 12 KB of script that does nothing until the page calls it.
The form-fill script (26 KB) is added only while someone is signed in. It finds a control's
purpose from its name before measuring it, and rests between scans of a page that keeps changing.
Script time over the first three seconds of a page, on one development machine:

| Page | Before 0.3.0 | Signed out | Signed in |
|---|---|---|---|
| Plain article | 17 ms | 1 ms | not measured |
| Shop, 300 products with a size and quantity each | 199 ms | 2 ms | 84 ms |
| 60 forms, 480 fields | 72 ms | 1 ms | 75 ms |
| Form on a page that never stops changing | 898 ms | 5 ms | 120 ms |

The fill button sits over the end of its field, so nothing on the page moves.

## Pack for the stores

```bash
pnpm run package:store   # build, check, then write store/solid-extension-{chrome,edge}-<version>.zip
```

The same source always gives the same bytes. `scripts/store-package.ts` leaves out source maps and
the pinned `key` (a store sets its own), and refuses a package with a permission that is not on
the approved list or not justified, a missing icon or file, a name or description over the limit,
a development address, remote code, or text turned into code. CI packs, then runs the browser
tests on the unpacked zip. Raise `version` in both `package.json` and `src/manifest.json` for each
submission. [submit.md](docs/store-listing/submit.md) is the checklist for the person who submits.

## Other browsers

**Edge** takes the same files; its zip differs only in name. Microsoft documents every interface
used here as supported. It has not been run in Edge itself, only in Chromium. Two things to look
at there: MDN's compatibility data says Edge does not accept a drawn toolbar icon, in which case the
default icon stays instead of the account photo, and Edge must keep `Alt+Shift+S` free.

**Firefox** is not supported, and there is no build: none could be tested here, and an
untested one that holds sign-in tokens should not ship. From
[MDN's compatibility data](https://github.com/mdn/browser-compat-data) (8.1.14), what it would take:

| Used here | In Firefox | Work |
|---|---|---|
| `background.service_worker` | Not supported | Also list the worker under `background.scripts`. Check that nothing relies on worker-only globals. |
| `sidePanel` | Not supported | `sidebar_action` in the manifest and `sidebarAction.open()`. The page itself can stay. |
| `storage.local.setAccessLevel` | Not supported | Content scripts could read the stored access decisions. Move them to the worker's IndexedDB, in every browser, with a migration. |
| `MessageSender.documentId` | From 153 | Form filling refuses to work without it, so 153 is the minimum. |
| `MAIN` world scripts | From 128 | None. |
| `identity.launchWebAuthFlow` | Supported, with another redirect address | The hosted client document would list it. Dynamic registration needs nothing. |
| Senders checked as `chrome-extension://<id>` | `moz-extension://<uuid>` | Take the origin from `runtime.getURL('')` in the three places that compare it. |
| Access to all sites at installation | People can withhold it | Ask for it at first sign-in and explain why. |
| Nothing | Data collection must be declared | `browser_specific_settings.gecko` with an ID and `data_collection_permissions`. |

The manifest and sidebar are small. The storage move and a Firefox run of the browser tests are
not: allow two to three days for one person, including the tests.

## License

MIT © Jesse Wright
