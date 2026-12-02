<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Claude Opus 5.5 -->
# Shell sessions

## Several Solid accounts at once (SH-03)

`SolidBackend` runs on pod-auth's account manager (`@jeswr/pod-auth/accounts`). Each account
has its own pod-auth core with its own session scope, DPoP key, refresh lock and credential
boundary, so signing in to a second account never signs the first one out.

Credential isolation rules:

- Every request names its account. `fetchFor(account)` sends through
  `manager.fetchFor(webId, { interactive: false })` (or that account's core `fetchFor` for
  build-time extra origins). Nothing in the shell uses the manager's `fetch`, which follows
  whichever account is active when it is called.
- A handle is bound to the exact grant (WebID, issuer, grant ID) that was live when it was made.
  If that account signs out, expires, or signs in again, the old handle fails with "Sign in to
  continue" instead of using the new grant. An unknown account or a missing session fails closed.
- Requests never start sign-in. Only an explicit sign-in owns the popup (one attempt at a time),
  and restore's `prompt=none` is refused, so one account's request cannot open a login for
  another.

Lifecycle:

- `restoreAll()` restores every remembered account on load; the shell keeps its own
  active-account pointer.
- `signIn({ webId })` for an account with a live session returns it without authorization
  (switching). Any other sign-in adds an account in a fresh scope; a failed or cancelled
  attempt leaves the other accounts alone.
- `signOut(account)` removes that account's scope (revocation, credentials, key) only.
- Expiry is per account: `onExpired(accountId)` reports the account whose grant pod-auth
  dropped, or whose own storage answered its credentials with 401. The reauthentication dialog
  signs in again with that account's WebID, never a provider hint, so it cannot land in a
  different account.
- An identity without exactly one verified storage is refused, and only its new grant is
  removed.

Sessions from the earlier single-account backend are in pod-auth's unscoped namespace, which
the account manager does not read: after this change each person signs in once more. On the
first start, the backend purges that namespace once with an unscoped legacy core's `logout()`
(revocation plus local deletion; it never prompts and has its own storage namespace, so the
manager's sessions are untouched). Success sets `suite.auth.legacy-purged.v1` in
`localStorage`; a failure is logged, never shown, and retried on a later start.

The app pod session (`lib/session/shell-pod-session.tsx`) sends through
`fetchFor(account)` for its own account, never the provider's active-account `fetch`.

## Sign-out cleanup

`beforeSignOut` handlers run while the account's session is still live, through a fetch
confined to that account's storage origin.
