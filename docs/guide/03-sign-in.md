<!-- AUTHORED-BY Claude Opus 5.5 -->
<!-- AUTHORED-BY Codex GPT-6 -->

# 3. Signing people in

`@jeswr/pod-auth` handles sign-in for both Solid-OIDC and LWS. Choose a single session,
[several WebIDs](#switch-between-accounts) or [React integration](#react). Each path gives
you a fetch that limits where credentials go.

The package skill, [pod-auth](../../packages/pod-auth/SKILL.md), has the full contract. This
chapter covers what an app author needs.

## Create the auth object

Make one per app session, as early as possible:

```ts
import { createPodAuth, type PodAuthOptions } from '@jeswr/pod-auth';

declare const ui: PodAuthOptions['ui']; // Your sign-in screens; see below.

export const auth = createPodAuth({
  clientId: 'https://app.example/.well-known/solid-client-id.jsonld',
  redirectUri: 'https://app.example/auth/callback.html',
  ui,
});
```

- **`clientId`** is the URL of your app's Client Identifier Document, a small JSON-LD file that
  tells identity providers your app's name, logo and callback URLs. Chapter 10 shows how to
  generate it. During local development you can use `{ dynamicRegistration: true }` with a
  `localhost` callback instead.
- **`redirectUri`** is the page the identity provider sends the user back to. It must be on
  your app's origin and listed in the Client Identifier Document.
- **`ui`** is three functions your app supplies. The SDK calls them when it needs the user.

## The three UI hooks

```ts
import type { PodAuthOptions } from '@jeswr/pod-auth';

declare function askForWebId(): Promise<string>;
declare function pickProvider(issuers: string[]): Promise<string>;
declare function openPopup(url: URL, signal: AbortSignal): Promise<string>;

export const ui: PodAuthOptions['ui'] = {
  // Called when login() was given no hint at all.
  getWebId: () => askForWebId(),
  // Called when a profile lists more than one identity provider.
  chooseIssuer: (issuers) => pickProvider(issuers),
  // Open the provider's page, wait for the redirect, return the full callback URL.
  getCode: (authorizationUrl, signal) => openPopup(authorizationUrl, signal),
};
```

`getCode` must return the **complete** callback URL, including its `code`, `state` and `iss`
query parameters, and must give up when `signal` aborts. Use a popup (or another window) whose
callback page posts its URL back to the opener. A full-page redirect does **not** work yet: the
sign-in state lives in the page that called `login()`, so navigating that page away loses it.

## Design the sign-in screen

Many people do not remember their WebID. Do not make it the only way in. The suite's sign-in
screen has two steps.

**Step 1, "Choose an account"**, appears only when accounts are remembered
(`auth.remembered()`). It is a rounded list of those accounts, one click each, ending with
**Use another account**, which opens step 2.

**Step 2, "Sign in"**, offers, in this order:

1. **A WebID field.** It also accepts a provider's address, for people who know that instead.
2. **"or"**, then one pill-shaped button per identity provider, in the provider's own colour,
   showing just its name and logo. Clicking one calls `auth.login({ issuer })` and the provider
   works out who the user is.
3. **Other provider**, an address field (with recently used providers) for anyone else,
   including people running their own.
4. A footer with **Get a pod** and **What is a WebID?** for people new to Solid.

### Use the shared sign-in card

`SignInCard` from `@jeswr/suite-ui/sign-in` draws this screen. It has no sign-in logic of its own:
you give it the providers and accounts to show, and it calls you back with what the user picked.
Load `@jeswr/suite-ui/styles/sign-in.css` after the suite-ui token, theme, density and component
styles.

Map the card's callbacks to `auth.login`, and pass `pending` and `error` back while a sign-in runs.
`@jeswr/pod-auth/directory` supplies a list of known providers, works out whether the text in the
WebID field is a WebID or a provider's address, and remembers the providers someone used:

```ts
import { IssuerNotAuthorizedError, type PodAuth } from '@jeswr/pod-auth';
import {
  createRecentProvidersStore,
  KNOWN_PROVIDERS,
  resolveLoginTarget,
} from '@jeswr/pod-auth/directory';
import type { SignInCardProps } from '@jeswr/suite-ui/sign-in';

declare const auth: PodAuth;
declare function render(props: SignInCardProps): void; // Draw <SignInCard {...props} />.
declare function enterApp(): void;

const recentProviders = createRecentProvidersStore(globalThis.localStorage);
const remembered = await auth.remembered();

function show(pending: SignInCardProps['pending'], error: string | null = null) {
  render({
    // Or your own list, home provider first. Check each provider works before you ship.
    providers: [...KNOWN_PROVIDERS],
    recentProviders: recentProviders.list(),
    // This single-session auth object remembers at most one account.
    recentAccounts: remembered.map((account) => ({
      webId: account.webId,
      name: account.displayName,
      photoUrl: account.avatar,
    })),
    pending,
    error,
    onAccount: (account) => {
      const issuer = remembered.find((entry) => entry.webId === account.webId)?.issuer;
      run({ kind: 'account', key: account.webId }, async () => ({ webId: account.webId, issuer }));
    },
    // The field accepts a WebID or a provider's address. Resolve it with plain, public fetch.
    onWebId: (input) =>
      run({ kind: 'webid', key: input }, async () => {
        const target = await resolveLoginTarget(input, { fetch: globalThis.fetch });
        return target.kind === 'webid' ? { webId: target.webId } : { issuer: target.issuer };
      }),
    onProvider: (provider) =>
      run({ kind: 'provider', key: provider.id }, async () => ({ issuer: provider.issuer })),
    onCustomProvider: (input) =>
      run({ kind: 'custom', key: input }, async () => ({ issuer: input })),
  });
}

type Pending = NonNullable<SignInCardProps['pending']>;
type Hint = { webId?: string; issuer?: string };

function run(pending: Pending, hint: () => Promise<Hint>) {
  show(pending);
  hint()
    .then((value) => auth.login(value).then(() => value.issuer))
    .then(
      (issuer) => {
        if (issuer !== undefined) recentProviders.remember(issuer);
        enterApp();
      },
      (error: unknown) =>
        show(
          null,
          error instanceof IssuerNotAuthorizedError
            ? "That provider can't sign in as this WebID. Try another."
            : 'Sign-in did not finish. Please check the address and try again.',
        ),
    );
}

show(null);
```

`render` stands for however your app re-renders; in React, keep the props in state and return
`<SignInCard {...props} />`.

The card shows the account list only when `recentAccounts` is not empty. Provider pills use the
provider's brand colour and logo when the suite knows it, and a monogram otherwise; set `color`
(a six-digit `#rrggbb`) or `iconUrl` to override. The
[suite-ui README](../../packages/suite-ui/README.md#shared-sign-in-card) lists every prop.

`resolveLoginTarget` throws `InvalidLoginAddressError` for text that is not a URL and
`NotALoginAddressError` when the address is neither a WebID nor a provider. Signing in through a
provider fails with `IssuerNotAuthorizedError` when the signed-in WebID's profile does not list that
provider. Pass
plain `fetch` to `resolveLoginTarget`, never `auth.fetch`: it reads public documents only.

## Restore the session on start-up

```ts
import type { PodAuth } from '@jeswr/pod-auth';

declare const auth: PodAuth;

const identity = await auth.restore();
if (identity === null) {
  // Show the sign-in screen.
} else {
  // identity.webId and identity.issuer say who is signed in.
}
```

`restore()` uses a refresh token stored next to a key that cannot be exported from the browser,
so it normally needs no UI at all. If the provider rejects that token, `restore()` makes one
silent attempt (`prompt=none`) through your `getCode` hook, so that hook must cope with a request
the user never sees; it never falls back to an interactive sign-in. If that fails it returns
`null`. A network failure also returns `null` but keeps the stored session, so a later retry can
still succeed.

## Find the user's pod

Use the verified and configured roots returned after login or restore. Pod-auth reads
`pim:storage` for the signed-in WebID. With a bare profile it can also verify a storage
containing that document on the same origin.

```ts
import type { PodAuth } from '@jeswr/pod-auth';

export async function findStorages(auth: PodAuth): Promise<string[]> {
  const identity = await auth.identity();
  if (identity === null) throw new Error('Not signed in');
  return [...identity.storages];
}
```

Let the user choose when there are several. An entry in `identity.storages` can be a configured
root, so do not infer ownership. If the list is empty, inspect `identity.storageDiscovery`.
Explain how to declare the pod on the profile or explicitly configure a trusted root in
`boundary.roots` when creating the auth object. Retry restore before connecting.

## Listen for session changes

```ts
import type { PodAuth } from '@jeswr/pod-auth';

declare const auth: PodAuth;
declare function clearAccountState(): void;

const stop = auth.on('logout', () => clearAccountState());
auth.on('expired', () => {
  // The stored session is gone; ask the user to sign in again.
});
stop();
```

On `logout`, drop every client, subscription and cache you built for that account.
`auth.logout()` revokes the refresh token when the provider supports it, deletes the local
session and key, and always emits `logout`, even if revocation fails. It does not sign the user
out of the provider's own website.

## Switch between accounts

With one `createPodAuth` instance, log out before changing accounts. For several signed-in
WebIDs, create one manager instead. WebID-less agents use the [Node entry](#server-side-agents).

```ts
import type { PodAuthOptions } from '@jeswr/pod-auth';
import { createAccountManager } from '@jeswr/pod-auth/accounts';

declare const options: PodAuthOptions;
const manager = createAccountManager(options);
await manager.restoreAll();

// Call from the account picker for a signed-in account.
export async function selectAccount(webId: string) {
  await manager.switchTo(webId);
  return manager.fetchFor(webId, { interactive: false });
}
```

Use `manager.accounts()` for the picker and `manager.add(hint)` for a new sign-in.
`switchTo` changes the active WebID locally. `manager.fetch` uses whoever is active at
the time of each call. Use `manager.fetchFor(webId)` for a multi-step action so it stays
with that account. Stop old subscriptions and clear the previous view before switching.
`manager.remove(webId)` signs out one account. `manager.dispose()` releases the manager
and keeps remembered sessions. See the [account tests](../../packages/pod-auth/src/accounts.test.ts).

## The safe fetch

Use `auth.fetch` when a user action can prompt for consent. Pass `auth.nonInteractiveFetch`
to clients used for background reads or sync. It can refresh credentials, but returns a
challenge that needs interaction as a 401. Both respect the session's credential boundary.
A 401 alone never adds a trusted destination.

To send credentials only to pods you list, for example in an app tied to one pod, turn the profile
roots off:

```ts
import { createPodAuth, type PodAuthOptions } from '@jeswr/pod-auth';

declare const ui: PodAuthOptions['ui'];

export const strictAuth = createPodAuth({
  clientId: 'https://app.example/.well-known/solid-client-id.jsonld',
  redirectUri: 'https://app.example/auth/callback.html',
  ui,
  boundary: { roots: ['https://pod.example/alice/'], automatic: false },
});
```

To keep profile roots but accept only some hosts, leave `automatic` out and pass
`eligible: (url) => url.origin === 'https://pod.example'`. `eligible` filters listed roots and
profile roots alike. These options only decide where credentials go; requests elsewhere still run,
without them.

Never call `registerGlobally`, never patch `globalThis.fetch`, and never add `Authorization` or `DPoP`
headers yourself.

`auth.identity()` tells you who is signed in without any network traffic. Do not treat a public
profile read as proof that the user signed in.

## Desktop apps

<!-- AUTHORED-BY Claude Opus 5.5 -->

A desktop app (Tauri, Electron) signs in like a mobile app: the provider's page opens in the
user's own browser, never inside the app, and comes back through a private-use URL scheme
(RFC 8252). `@jeswr/desktop-auth` supplies `ui.getCode` for this. It needs two functions from the
app's shell: one that opens a URL in the browser, and one that listens for URLs routed to the app.
Tauri's `openUrl` and `onOpenUrl` plugins have exactly these shapes.

```ts
import { createDesktopCodeDriver } from '@jeswr/desktop-auth';
import { createPodAuth } from '@jeswr/pod-auth';

declare const shell: {
  openUrl(url: string): Promise<void>;
  onOpenUrl(listener: (urls: string[]) => void): Promise<() => void>;
};
declare function askForWebId(): Promise<string>;

const redirectUri = 'com.example.app:/oauth/callback';
const auth = createPodAuth({
  clientId: 'https://example.github.io/app/solid-client-id.jsonld',
  redirectUri,
  nativeRedirect: true,
  ui: { getWebId: askForWebId, getCode: createDesktopCodeDriver({ host: shell, redirectUri }) },
});
```

Publish the matching Client Identifier Document with `desktopClientIdDocument`. It sets
`application_type: native`, which providers need before they accept a scheme redirect. Register
the scheme with the operating system, and on Windows and Linux make a second launch hand its URL
to the running app (Tauri's single-instance plugin), or the callback never arrives. Tokens and
keys stay in the webview; the shell only ever sees the authorization URL and the callback.

## Server-side agents

Bots, importers and MCP servers use `@jeswr/pod-auth/node`:

- `forClientCredentials` signs in as a service with a client ID and secret.
- `forCid` signs in as an LWS agent with a Controlled Identifier document and a private key you
  provide.

Both return the same `fetch` shape, so the rest of your code does not change. Both require an
explicit list of storage roots the agent may touch.

## React

For just the sign-in lifecycle, `PodAuthProvider` and `usePodAuth()` from
`@jeswr/pod-auth/react` mirror one auth object. To add account switching to those components,
wrap them in [`AccountsProvider`](../../packages/suite-sdk/src/accounts.test.ts) from
`@jeswr/suite-sdk` and manage `restoreAll()` and `dispose()` yourself.

For the full data layer, mount
`SuiteSdkProvider` from `@jeswr/suite-sdk/react` with `clientId`, `redirectUri` and `ui`,
or supply your own `manager`. The provider handles restore and connects one storage
(`storageUrl` or the active account's first root). Dispose a caller-owned manager yourself.

| In a component | Use |
| --- | --- |
| Sign in, sign out, handle expiry | `useSession()`. On `expired`, let the user sign in again or choose an account. |
| Add, switch or remove accounts | `useAccounts()`. The provider includes the account context. |
| Display a name and photo | `useProfile(webId)`. Other people's profiles are fetched without credentials. |
| Discover support | `useCapabilities()`. Wait for the relevant capability before enabling a control. |
| Locate a collection | `useTypeIndex()` for the active storage. See [Type Index limits](04-reading-and-writing.md#find-and-register-data-with-the-type-index). |
| Read a file or folder | `useResource(url, parse)` passes a `ReadResult` to your parser. `useContainer(url)` supplies `listing`. Both expose `refresh` and `error`. |
| Keep the view current | `useSubscription(url, handler, { onResync })`. Refresh after changes and after a gap, including when the tab becomes visible again. |
| Run a user action | `useStorage()`. A retained handle rejects after an account switch. See [queued writes](06-live-updates-and-offline.md#work-offline). |

Render-time reads are non-interactive. When `category` is `reauth`, offer a button to retry
through `useStorage().read` if signed in, or to sign in otherwise. The React storage wrapper
collects `listAll` into an array. For code expecting the underlying `StorageClient`, use
its `client` property once connected.

See the [provider example](../../packages/suite-sdk/README.md#react-façade-react-sdk-app-01),
[session tests](../../packages/suite-sdk/src/react/facade.test.ts) and
[resource and subscription tests](../../packages/suite-sdk/src/react/hooks.test.ts).

Next: [reading and writing data](04-reading-and-writing.md).
