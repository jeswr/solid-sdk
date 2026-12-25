<!-- AUTHORED-BY GPT-6.1 Sol -->
# @jeswr/app-session

Shared browser sign-in wiring extracted from Pod Docs and Pod Drive. Private and experimental;
security-critical because it configures client identity, development loopback policy and legacy
credential cleanup. No mirror repository is configured.

| Entry | Exports |
| --- | --- |
| `@jeswr/app-session` | `createAppPodAuth`, `publicFetch`, `isLoopbackHost`, `allowInsecureLoopback`, `appUrl`, `authFlowHolder`, `lazyElementGetCode`, `getCodeThroughHolder`, `AUTH_FLOW_ELEMENT`, `IssuerChoiceRequiredError`, `readProfile`, `deriveSession`, `signInError`, `consumeAutologinAccount`, `clearLegacyCredentials`; associated option, profile, session and legacy-key types |
| `@jeswr/app-session/react` | `SessionProvider`, `useSession`, `SessionGate`, `LoginScreen`, `signInProviders`, `issuerChoiceProviders`, `LOOKUP_TIMEOUT_MS`, `PROFILE_TIMEOUT_MS`, `IDENTITY_RECHECK_MS`, `LINK_SUGGESTED_ACCOUNT_NAME`; associated props (including `SessionGateProps`) and `SessionContextValue` |
| `@jeswr/app-session/testing` | Vitest-only `describeSessionHeader`, `fakePodAuth`, `deferred` and public identity fixtures (`identity`, `WEB_ID`, `ISSUER`, `POD_ROOT`) |

Create the getter once at the application boundary. The package reads no bundler environment
variables; pass the app's base URL, client ID, development flag and provider settings explicitly.
React is an optional peer used by `/react`; `/testing` requires the consumer's Vitest environment.

```tsx
import { createAppPodAuth } from '@jeswr/app-session';
import { SessionProvider, SessionGate, LoginScreen } from '@jeswr/app-session/react';

// Module scope: one getter for the page lifetime. Defaults to <base>clientid.jsonld and
// <base>callback.html on the current origin, resolved on first use.
const getPodAuth = createAppPodAuth({ base: import.meta.env.BASE_URL, dev: import.meta.env.DEV });

export function SignIn() {
  return (
    <SessionProvider getPodAuth={getPodAuth} appName="Example" dev={false}
      legacyCredentials={{ sessionStorage: ['example:old-flow'] }}>
      <SessionGate appName="Example" login={
        <LoginScreen appName="Example" homeIdp="https://provider.example/"
          homeIdpName="Home provider" knownProviders="https://provider.example/" />
      }>
        <main>Signed-in application</main>
      </SessionGate>
    </SessionProvider>
  );
}
```

`createAppPodAuth` returns a lazy, single-flight getter with retry after initialization failure.
It registers the authorization element lazily and reads the current holder at login time, including
under StrictMode. Dynamic registration and insecure HTTP require both `dev: true` and a loopback
page hostname. Production client IDs are validated by pod-auth as HTTPS Client Identifier Document
URLs; a missing client ID (and no `base` to derive one) outside development loopback rejects.
Explicit `clientId`/`redirectUri` override the `base` defaults. Optional `chooseIssuer`,
`boundary`, `storage`, `preemptive` and `maxReplayBodyBytes` are forwarded to pod-auth.
Set `preemptive: true` for an app that works with Inrupt PodSpaces: it sends the account's sign-in
on the first request to the account's own storage, which PodSpaces needs.

Create the getter once at module scope and pass the same function on every render:
`SessionProvider` restarts its startup (restore) whenever `getPodAuth` changes identity, which
also aborts any pending login.

`SessionProvider` accepts an optional `auth` for tests, `lookupTimeoutMs` (default 15 seconds),
`profileTimeoutMs` (default 10 seconds; a stalled post-login profile read is aborted and falls back to
the verified storages), and a `readProfile` seam `(webId, fetch, signal)`. While signed in it re-checks
`auth.identity()` on tab visibility, window focus and `storage` events (one shared check at a time), so
another tab's sign-out or account switch clears or replaces this tab's session. A tab that stays
visible and focused gets none of those events, so the same check also runs every `identityRecheckMs`
(default 30 seconds) while the tab is visible; after a foreign change the remembered-account list is
read again. Pass `dev` to enable development HTTP address/deep-link handling.
`useSession` preserves the apps' context contract, including fetch, restore, startup retry,
recent accounts/providers and explicit issuer choice. `accountFetch` is pinned to the account signed in at that render: every request goes through
pod-auth's `fetchFor({ webId, issuer })` for that account, which pod-auth refuses once the account
signed out or another replaced it. Capture it for a multi-step operation and the later steps reject
instead of running under another account. The function is stable while the same account stays
signed in; signed out it is the public fetch. `fetch` itself is unchanged and follows the current
account. `verifiedStorages` lists the storages pod-auth has verified for `webId`, and is empty while
signed out. Use it to decide where the session fetch may read a document that a profile names, such
as a Type Index. Storages the public profile only claims are never in it, even when
`session.podRoot` had to come from one. The array changes only with the account or the list, so it
can be a hook dependency.
An `expired` event sets the error “Your session ended. Sign in again.”. A failed sign-out is retried
once; if it fails again the error says the device may still hold the session. Login attempts receive abort signals;
unmount and logout abort pending work. Cancellation does not call logout.

`useSession().cancelLogin()` abandons the sign-in in flight, if any (for example when the user
closes a sign-in dialog during an address lookup): it aborts the lookup or login, ignores its
result, clears `pending`, the error and any issuer choice, and never calls logout. With nothing
in flight it does nothing.

Behaviour change against the Docs/Drive copies this package replaced: a login still in flight
when the provider unmounts or the user signs out is now aborted through `login(hint, { signal })`,
so pod-auth discards any grant it obtained; before, such a late login could still persist a
session. Both cases are pinned in tests.

`LoginScreen` accepts `appName`, `knownProviders` (comma-separated addresses), `homeIdp`,
`homeIdpName`, `dev` and `as` (`"main"` by default; pass `"div"` inside a dialog or a page
that already has a `main` landmark). Its default home is `https://solidcommunity.net/`; remaining providers
come from pod-auth's directory. The sign-in card stylesheet is imported by the React entry.
The fieldset reset is inline, so hosts need no `.login-sign-in` rule. Host applications retain
their layout CSS and signed-in views and load suite-ui's tokens, theme, density and components
styles for the card.

`SessionGate` reads `useSession` inside `SessionProvider`. Its required props are `appName`
(loading heading), `login` (the app's configured sign-in node) and `children` (signed-in content).
It mounts children only when both `webId` and `session` exist. Otherwise it shows a loading card
while restoring, while startup is neither ready nor failed, or while an identity awaits its profile;
once signed out and settled it renders `login`. The labels are “Restoring your session…”,
“Loading your account…” (an identity awaits its profile) and “Starting sign-in…” (startup, no
account yet). Optional `renderLoading(label)` replaces the default `role="status"`
text (for example, with a spinner); provide an accessible status in that renderer. Loading keeps
the host hooks `main.login-screen[data-loading=true] > section.login-card > h1 + p.login-sub`
(no `aria-busy`: a busy ancestor can make assistive technology hold the live status back).

Public profile reads use the captured pristine fetch with cookies omitted. Only pod-auth establishes
identity and credential grants. The public profile supplies the display name and avatar (kept only
when it is an absolute HTTPS URL without credentials). The pod root is the first of pod-auth's
verified `identity.storages`; the profile's first `pim:storage` is used only when pod-auth verified
none, otherwise the WebID origin for public browsing, with a trailing slash. This fallback never
widens pod-auth's credential boundary. The profile effect is keyed on the WebID and the verified
storages, so a second identity snapshot of the same account keeps the signed-in tree mounted; a
different WebID always passes through a null session first. Autologin fragments become account
suggestions only, and such a row is named “Suggested by the link you opened”
(`LINK_SUGGESTED_ACCOUNT_NAME`) unless this browser already remembers the account.
Legacy keys are removed independently from IndexedDB, localStorage and sessionStorage, even when
one store or key is unavailable.

Build dependencies first, then run `pnpm --filter @jeswr/app-session build`, `typecheck`, `lint`
and `test`. Tests run in jsdom with per-file 100% lines, branches, functions and statements for `src/`.

`describeSessionHeader({ appName, loginName, act, renderApp })` registers four Vitest
checks for a standalone host. Pass the header title and sign-in name separately,
Testing Library's `act`, and a renderer that spreads its argument onto `SessionProvider`
around the themed app. Mock the private view with `data-testid="browser"` and the
host's loading element with `role="status" data-testid="loading"` and its supplied
label. See the Docs and Drive `App.header.test.tsx` files for examples. The suite
uses jsdom, jest-dom matchers and Testing Library cleanup.
