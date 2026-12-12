This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Sign-in

<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
Pod Manager uses `@jeswr/pod-auth` and the shared `SignInCard`. Choose a remembered account,
enter a WebID or provider address, or pick a provider. `NEXT_PUBLIC_HOME_IDP` and
`NEXT_PUBLIC_HOME_IDP_NAME` configure the first provider; `NEXT_PUBLIC_KNOWN_PROVIDERS` optionally
supplies a comma-separated provider list. Existing `?webid=` and `#autologin/` links suggest an
account and require a click.

The core owns refresh-based restore and logout. Every Pod operation receives `auth.fetch`
explicitly; global fetch stays public. Source imports keep a separate pristine transport.
The HTTPS `/clientid.jsonld` route registers `/callback.html`. Dynamic registration and HTTP
are allowed only in development on loopback, so use `pnpm dev` for local HTTP sign-in.
Old app-local credentials are cleared on first startup after migration.

## Live updates

<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
`@jeswr/pod-notifications`' shared `watchInvalidations` discovers the active view's storage and selects Solid
WebSocket/StreamingHTTP, LWS push, legacy NSS or 30-second ETag/membership polling.
Changes, first connection and missed-event resync reload the view through the existing
500 ms debounce. The session's `podFetch` supplies authentication; discovered service,
stream and socket endpoints remain on the topic's origin. Changing the view, signing out
or unmounting aborts setup and closes the subscription, including best-effort deletion of
safe Solid channel ids and LWS subscriptions. Foreign gateways and missing browser transports
switch to polling without repeated discovery. If storage metadata cannot be discovered,
periodic full-refresh hints retain 30-second refreshes of the already-readable view.

## Category listings

`ProductivityStore.list()` now rejects with HTTP 403 when the pod denies access to a
category container. The view shows an error so users can tell when they lack permission.
A missing container (HTTP 404) still returns an empty list. If an individual item cannot
be read, the store skips it and returns the other items.

## Integrations (Connect sources)

<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
The adapters now live in `@jeswr/pod-connectors`. Thin shims under
`src/lib/integrations` preserve app import paths; its registry injects the literal
Next.js environment values and the hooks create Pod/source ports at import time.

The `/connect` catalog ships 30 apps (see `docs/integrations-catalog.md`); the 8 Tier-A
adapters (Spotify, GitHub, Strava, Reddit, Discord, Twitch, Notion, Dropbox) run in
**demo mode** (fixture data, honestly labelled) until configured. To take one live, set
its env var at build time:

| App | Live when set | Also needs |
|---|---|---|
| Spotify | `NEXT_PUBLIC_SPOTIFY_CLIENT_ID` | — (secretless PKCE) |
| GitHub | `NEXT_PUBLIC_GITHUB_CLIENT_ID` | `NEXT_PUBLIC_GITHUB_TOKEN_PROXY` |
| Strava | `NEXT_PUBLIC_STRAVA_CLIENT_ID` | `NEXT_PUBLIC_STRAVA_TOKEN_PROXY` |
| Reddit | `NEXT_PUBLIC_REDDIT_CLIENT_ID` | — (installed-app flow) |
| Discord | `NEXT_PUBLIC_DISCORD_CLIENT_ID` | — (secretless PKCE) |
| Twitch | `NEXT_PUBLIC_TWITCH_CLIENT_ID` | `NEXT_PUBLIC_TWITCH_TOKEN_PROXY` |
| Notion | `NEXT_PUBLIC_NOTION_CLIENT_ID` | `NEXT_PUBLIC_NOTION_TOKEN_PROXY` |
| Dropbox | `NEXT_PUBLIC_DROPBOX_CLIENT_ID` | — (secretless PKCE) |

`*_TOKEN_PROXY` = a tiny serverless endpoint that forwards the PKCE code→token exchange
adding the client secret, for the platforms that refuse secretless public clients. Each
platform's full registration checklist is in its adapter's `metadata.requirements`
(rendered on the app's connect page). Register `<origin>/oauth-callback.html` as the
redirect URI everywhere. `*_TOKEN_PROXY` URLs require HTTPS, except HTTP on `localhost`,
`127.0.0.1` or `[::1]` for local development proxies. Proxies must return JSON token
responses: `scope` may be a string or an array of strings (Twitch), joined with spaces;
other scope types are ignored. GitHub exchanges request JSON; form responses are unsupported.
Access tokens live in memory. Hosts may inject the SDK encrypted refresh vault; Node CLI
`--vault` requires `CONNECTOR_VAULT_KEY` (missing key exits 2); a key alone warns and stays
in memory. Never expose that key through `NEXT_PUBLIC_*` variables.

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy

Pod Manager is a static export published on GitHub Pages at
<https://jeswr.github.io/solid-sdk/pod-manager/> by `scripts/build-pages.mjs` (the `pages`
workflow), which sets `NEXT_PUBLIC_APP_ORIGIN` and `NEXT_PUBLIC_BASE_PATH`. `npm run build:prod`
reproduces that build locally. The Dockerfile and `deploy/Caddyfile` are the earlier
self-hosted setup on solid-test.jeswr.org, which was retired in November 2026 to stop AWS costs.
The data-integration OAuth apps registered against that host's `/oauth-callback.html` need new
redirect URIs before those integrations work from Pages.

<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
Notification delivery distinguishes a readable profile without an inbox (`NoInboxError`)
from an unreadable profile (`ProfileUnreadableError`, retaining the HTTP status when available).

<!-- AUTHORED-BY GPT-6.3-Astra (OpenAI Codex) -->
## Shared issues and contacts

The Issues editor saves changes to the original task document under `issues/`.
It preserves unchanged fields, including their original RDF terms, along with
the reporter, tracker, comments and labels. A tracker column takes precedence
over Pod Manager's fallback in-progress marker.

Before moving a tracked task, Pod Manager checks the standard workflow in
`tracker.ttl` beside `issues/`. If the workflow is custom or cannot be verified,
use the Issues board to move the task. You can still edit other fields here.
Both Issues and Contacts need a version tag (ETag) from the pod to save an edit
without overwriting concurrent changes.

After an explicit save, a new assignee and people selected in **Mention people**
receive the title and a link via their Solid inbox, when available. A selection
applies to one save. The editor never infers recipients from the description.
Notifications grant no access. If delivery fails, the saved issue remains in the pod.

Contacts shows the optional organization on local and DAV cards. It maps to
`vcard:organization-name` and the first component of vCard `ORG`. Import keeps
additional organizational units alongside the note.

### Running the two-app task test

Run from the workspace root with Node 24. The ordinary Vitest run uses the
in-memory pod. To run the same test against a fresh local Community Solid Server
account, start the suite's loopback-only CSS 7 helper in one terminal.

```sh
node packages/app-session/test/standalone/css.mjs 33973
```

Once the server is listening, run the test in a second terminal.

```sh
ISSUES_CSS_PORT=33973 pnpm --filter @jeswr/app-pod-manager exec vitest run src/lib/issues-roundtrip.test.ts
```

Stop the helper with Ctrl-C. The account and seeded pod use temporary storage.
