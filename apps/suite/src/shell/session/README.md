<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Claude Opus 5.5 -->
<!-- AUTHORED-BY Claude Fable 5.2 -->
<!-- AUTHORED-BY Claude Opus 5.6 -->
# Shell sessions

## Several Solid accounts at once (SH-03)

`SolidBackend` runs on pod-auth's account manager (`@jeswr/pod-auth/accounts`). Each account
has its own pod-auth core with its own session scope, DPoP key, refresh lock and credential
boundary, so signing in to a second account never signs the first one out.

Credential isolation rules:

- Every request names its account. `fetchFor(account)` sends through
  `manager.fetchFor(webId, { interactive: false })`. Only a request to one of the build-time
  extra origins (the push relay) goes through that account's core `fetchFor`; an empty list,
  and every other URL on a relay-scoped handle, takes the non-interactive path, because the
  core's scoped fetch sends those URLs through the account's interactive fetch. Nothing in the
  shell uses the manager's `fetch`, which follows whichever account is active when it is called.
- A handle is bound to the exact grant (WebID, issuer, grant ID) that was live when it was made.
  If that account signs out, expires, or signs in again, the old handle fails with "Sign in to
  continue" instead of using the new grant. An unknown account or a missing session fails closed.
- Requests never start sign-in. Only an explicit sign-in owns the popup or native auth session
  (one attempt at a time), and restore's `prompt=none` is refused, so one account's request
  cannot open a login for another. All cores share one `getCode`: it serves the window once, to
  the attempt that is authorizing, and the window closes when that attempt ends. A second code
  flow during the same attempt (another account's core) is refused.

Lifecycle:

- `restoreAll()` restores every remembered account on load; the shell keeps its own
  active-account pointer.
- Each account restores on its own, with a 30 s limit, and is usable as soon as it is live. The
  shell opens when the active account is live, when every backend has answered, or after 10 s,
  whichever comes first (see "Unverified sessions").
- `signIn({ webId })` for an account with a live session returns it without authorization
  (switching). A grant the manager already holds for that WebID is accepted without
  authorization. A remembered account that did not restore at start-up (offline, say) is
  restored again, alone, before any window opens: pod-auth's `AccountManager.restore(webId)`
  leaves every other core untouched (sst-ab8d). With a manager that lacks it, the retry runs
  only while no account is live, because `restoreAll()` would start a new session epoch for
  every live core and fail their in-flight and relay-scoped requests; signing in then
  authorizes again. A relay-scoped handle that fails is rebuilt on its next request. Any other sign-in adds an account in a fresh scope; a failed or cancelled attempt
  leaves the other accounts alone. Switching accounts while the window is open does not discard
  the sign-in: the backend has already committed the session, so the shell records it and makes
  it active. A sign-out during the attempt still discards it, and so does a newer sign-in that
  is still waiting or has completed (the last thing the person did wins); a newer sign-in that
  failed or was cancelled discards nothing. The
  backend's `discard` then removes that account's scope from pod-auth, so a reload does not
  restore an account the shell never listed. A sign-in of the same WebID while that removal is
  still queued authorizes again instead of reviving the discarded grant. The removal is queued
  behind pod-auth's lock and can fail, or the page can close first, so `discard` first records
  the grant's ID (pod-auth's public name for the grant; no WebID, token or key) under
  `suite.auth.pending-discards.v1` in `localStorage`, and takes it back once the manager no
  longer holds the grant. `restoreAll()` does not list, and never revives, a grant recorded
  there, and tries its removal again. Where `localStorage` is blocked the removal is best
  effort, as before. A pointer pod-auth cannot restore (offline, say) keeps its record until a
  start that restores it; the list is capped at 32.
- `signOut(account)` removes that account's scope (revocation, credentials, key) only. An
  account that is not live here (another tab signed it in, or it did not restore) is ended with
  `forget(webId)`, which drops its pointer, then revokes and purges its remembered scope
  (sst-cf30). A manager without it falls back to `restore(webId)` or `restoreAll()` and `remove`,
  and a pointer it cannot restore keeps its record.
- Expiry is per account: `onExpired(accountId)` reports the account whose grant pod-auth
  dropped, or whose own storage answered its credentials with 401. The reauthentication dialog
  signs in again with that account's WebID, never a provider hint, so it cannot land in a
  different account.
- A 401 from the account's own storage ends only the shell's session for that account. The
  manager keeps the grant (only an explicit sign-out revokes it) and its stored refresh token is
  unchanged. This tab never revives that grant: signing in again authorizes afresh. After a
  reload, `restoreAll()` brings the account back if its refresh still works; a 401 that
  persists ends it again on the first request to its storage. A 401 outside the account's
  storage is that resource's answer and ends nothing.
- An identity without exactly one verified storage is refused, and only its new grant is
  removed.
- `grantResource(account, url)` returns a handle over pod-auth's resource grant. pod-auth
  returns the same grant object for any URL an existing grant covers, and revoking it ends it
  for every holder, so the backend counts open handles per core and grant (sst-3f71). Each
  handle's `revoke()` lets go once; the grant is revoked only when the last handle lets go and
  the core still holds it. `{ agreedBefore: true }` stands for the click, for one exact address that
  `lib/other-pods/agreements.ts` still lists for this account.
  That option and `{ exact: true }` give an address a grant of its own beside a folder's.

Sessions from the earlier single-account backend are in pod-auth's unscoped namespace, which
the account manager does not read: after this change each person signs in once more. On the
first start, the backend purges that namespace once with an unscoped legacy core's `logout()`
(revocation plus local deletion; it never prompts and has its own storage namespace, so the
manager's sessions are untouched). Success sets `suite.auth.legacy-purged.v1` in
`localStorage`; a failure is logged, never shown, and retried on a later start.

The app pod session (`lib/session/shell-pod-session.tsx`) sends through
`fetchFor(account)` for its own account, never the provider's active-account `fetch`.

## Unverified sessions

A remembered session that could not be checked (no connection, or a provider that does not
answer) is neither live nor ended. For such an account:

- `status` is `ready`, so apps show saved copies and keep the changes that they can queue without a
  checked sign-in (after an offline start, Drive's text edits are not among them), and the context's
  `unverified` is present. `SessionGuard` shows a notice with Try again and Sign in again, never
  the "session ended" dialog.
- Nothing is sent with your sign-in, or by an app's own requests. The connection monitor still
  sends a `HEAD` without credentials to the account's storage while the pod is unreachable, and
  reads of public pages stay possible. `fetch`, `fetchFor` handles and `grantResource` reject with a `TypeError`
  caused by fetch's own "Failed to fetch", which apps already treat as a lost connection.
  `isSignedInAccount` stays false. A handle made meanwhile binds once, to the first verified
  session of that account.
- It is checked again on `online`, on window focus, every minute while online, and on request.
  A check never opens a window. If it succeeds, the listed account and `sessionVersion` stay the
  same, so typing is not lost, and `online` and `focus` are dispatched so that apps send and
  reload. If the provider refuses the grant, the status becomes `expired`.
- A sign-out while a check is under way stands: a late answer never brings the account back.
- A grant that the provider refuses ends its account at once, not when the slowest provider in the
  round has answered.

## Sign-out is recorded first

Signing out writes the Solid account to `suite.accounts.signing-out.v1` in `localStorage` before it waits
for anything (`signed-out.ts`). The record is removed when the backend has finished, or when that
account signs in again.

- Every other tab hears of it through the `storage` event and takes the account off its screen at once,
  checked or not. Its backend's `signedOutElsewhere` lets go of that tab's session without ending the
  stored grant, which the signing-out tab may still be saving open documents with. The tab never edits
  the stored list for it, which may by then hold a newer sign-in.
- The signing-out tab holds a Web Lock per account until its documents are closed. Other tabs clean up
  the account's saved copies, and a new tab finishes a recorded sign-out, only after that lock. A
  tab that closes lets go of it. Without Web Locks both happen at once.
- Until the sign-out is done, this tab refuses to sign in. A sign-in made in another tab while this one
  waited clears the record and stands: this tab then only lets go.
- If the tab closes first, or the backend fails, the next start does not list the account and
  finishes the sign-out.
- Cleanup that needs the live session gets 10 seconds; the sign-out then goes on without it.
- pod-auth keeps its own record too: its pointer is dropped before anything is revoked, and none of
  its cross-tab locks is held during a request, so one silent provider delays no other sign-out.
- An account that is not live is ended with `forget`, which asks its provider for nothing first. In the
  native app a grant that no check has read yet is restored first, for up to 30 s, so that a
  refused unlock can keep it.

Where `localStorage` is blocked, other tabs learn of a sign-out on their next request or check.

`SessionBackend.unverified(account)` tells the two cases apart. For Solid accounts it is false
after pod-auth's `expired` event, a 401 from the account's storage, a refused unlock, or once
pod-auth no longer remembers the account.

## Extension sign-out when storage refuses the marker

`ExtensionBackend.signOut` records each sign-out whose disconnect the extension has not
confirmed in `localStorage` (`EXTENSION_SIGNED_OUT_KEY`), so no
tab restores the account and the next sign-in asks for a new approval. When that write fails
(storage blocked, or full while reads still work) the backend remembers the sign-out in memory
instead: for the life of that tab the "extension still has access" notice still shows, restore
returns nothing and the next sign-in asks for a new approval. An approval, a confirmed
disconnect, or a later sign-out whose marker is stored ends the stand-in. Other tabs and a
reload cannot be covered without storage: there the kept binding restores and signs in without
a new approval. The notice names the side panel's "Revoke", which ends the binding everywhere.

## Sign-out cleanup

`beforeSignOut` handlers run while the account's session is still live, through a fetch
confined to that account's storage origin.

`src/lib/session/device-storage.ts` and `device-databases.ts` list every per-account
`localStorage`, `sessionStorage` and IndexedDB name, and what signing out does with it: delete
it, keep it as unsaved work (counted in the sign-out notice, which offers Discard), or keep it
as a setting. Sign-out, "Sign out of all accounts", accounts that ended elsewhere and Settings >
Offline > "Clear saved copies" all follow that list. `test/device-storage.test.ts` fails when the
source builds a storage name from an account that is not listed. Docs and Sheets copies are
deleted when everything in them reached the pod; one that cannot be read to tell counts as
unsaved. Unsaved whiteboards, presentations and Publish pages are kept and counted like notes, and so are
photos still waiting to upload.
Sign-out first closes open documents and saves open boards and presentations (`open-copies.ts`),
while the session still works. Discard does nothing for an account that has signed in again, in
any tab.

Work that sign-out does delete (a Journal entry or a task being written) is asked about first:
`unsaved-drafts.ts` names the apps, for this account or, for "Sign out of all accounts", for
everyone on the device.

## Several tabs

Tabs share the stored account list (`suite.accounts.v1`), and each keeps its own active account.
A tab writes its own accounts plus those another tab added, so neither tab's sign-in is lost, and
it lists the added ones after a reload. An account that leaves the stored list signed out
elsewhere: the tab drops it, cleans up after it, says so, and never writes it back. The recorded
sign-out above usually arrives first; the list covers accounts that aren't recorded, such as the
extension's. "Sign out of
all accounts" covers this tab's accounts, the stored list and every stored sign-in the backend
remembers (`SessionBackend.storedAccounts`).

<!-- AUTHORED-BY Claude Opus 5.5 -->
## Native refresh token and unlock (MOB-P4 S12)

On native builds the backend passes pod-auth `refreshTokens`, suite-native's adapter over the
`SuiteSecureStore` plugin (loaded lazily on first use). The web keeps IndexedDB. The token is
gated behind Face ID, a fingerprint or the passcode when the device supports user presence and
the native unlock preference is on (default off). The preference lives in the native plugin, not
in `localStorage`, and native code gates every write while it is on, so a page script cannot
downgrade it; turning it off asks the device owner to confirm (sst-72th). `nativeUnlock()` and
`setNativeUnlock(enabled)` are the backend's API for the toggle under Settings > Account >
Account security, which the accounts context offers as `nativeUnlock` and which shows only in the
native app (sst-e090); a change re-gates the tokens held in memory at once. `nativeUnlock()`
answers `{ enabled, available }`: `available` is the secure store's `status().userPresence`
(false when the status cannot be read). Without a screen lock nothing is gated whatever the
preference says, so Settings shows the toggle off and disabled with "Set a screen lock on this
device to use this." instead of claiming protection the device cannot give.

Signing out of an account whose grant stayed locked asks to unlock it first, because revoking it at
the issuer needs its token. A refused unlock keeps the grant and returns a persistent notice
(`lockedSignOut`, sst-htgg). When the provider cannot be reached, or an unlock is refused only
after the account went, the account is signed out here and pod-auth keeps the grant for one use,
revoking it (`pendingSignOut`, `refusedSignOut`, sst-6c4a): the backend asks it to try again on
`online`, and each start's restore does too. Cancelling a sign-in
dismisses its repeated unlock prompt, and a platform lockout fails with `locked-out` (sst-nmgf).
Token reads pass on pod-auth's signal (and the unlock read the sign-in's), so the native store
dismisses a prompt whose read was abandoned; an abandoned read is not counted as a refusal, and
its grant still asks to unlock before a login of that WebID.

A refused unlock (`cancelled`, `background`, `lockout`) during a restore is swallowed by
pod-auth's account manager, so that account stays remembered but not live and nothing is signed
out. The backend records the refusal per WebID. "Sign in again" for that account first retries
its restore, which asks to unlock again, and otherwise asks to unlock the recorded grant; a
refusal rejects with `cancelled` (or `locked-out`) and never falls through to a login over the
stored grant. Once unlocked, the stored grant is restored alone (sst-ab8d) instead of being
replaced by a new login; only a manager without single-account restore, while another account
is live, still needs one. A provider-address sign-in that races a refused start-up restore is
cancelled too. Only a refusal during the attempt for the account it may land in cancels it: the
WebID being signed in, or for a provider address any account that was not live when the attempt
began. A refused refresh of a live account prompts for that account, not for the sign-in
(sst-c9cf), unless the provider login then lands in that same account: a refusal during the
attempt for the WebID the login returns cancels it before the session is accepted. A recorded
grant that another tab has since replaced reads as missing on its next read, and that read
clears the record.
