<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
# Extension E2E tests

Use Node.js 24 and the workspace lockfile, from the solid-sdk root:

```sh
pnpm install --frozen-lockfile
pnpm --filter @jeswr/app-extension exec playwright install chromium
pnpm exec turbo run build --filter=@jeswr/app-suite --filter=@jeswr/app-extension^...
pnpm --filter @jeswr/app-extension run test:e2e
```

CI packs the store zip and runs the same specs on its contents in `.github/workflows/extension.yml`; `gate.yml` covers lint,
typecheck, unit tests and build. The command builds `dist/`, then Playwright's global
setup starts an in-memory Community Solid Server on port 3000, seeded from
`setup/seed.json` and `setup/templates/pod/`, with an isolated Components.js module root
(see `setup/css-server.ts`). It discovers the unpacked
extension's ID and starts the test sites on ports 8080 and 8081 with matching Client
ID Documents. The Drive test starts the Suite production build on another loopback
port. No separately running server or live pod is needed.

The seed has three independent accounts with password `test-password-123`.

| Account | Pod | Private telephone fixture |
|---|---|---|
| Alex Wilder · `test@example.com` | `test-pod` | `+1 (202) 555-0142` |
| Morgan Chen · `work@example.com` | `work-pod` | `(+44) 20 7946 0000` |
| Riley Sato · `sai@example.com` | `sai-pod` | `011 44 20 7946 0001` |

Each pod has its own private note. Riley's pod exercises SAI registry discovery.

Each test loads the real extension in a fresh persistent context using headless
Chromium (`channel: 'chromium'`, which supports extensions). No display server is
needed. The suite has zero retries.

Popup sign-in does not grant unrelated web origins access. The fetch/navigation
tests first check that the ungranted test site gets only the `window.solid` stub, then
grant it through the real flow: a user click calls `window.solid.requestAccess`, and the
test approves the consent window (profile picker included). The revocation test checks
that a captured `fetch` stops working on the next request.

`multi-profile.spec.ts` adds Alex and Morgan through the profile controls, explicitly
binds `http://localhost:8080` to Alex and `http://localhost:8081` to Morgan in the
consent picker, and checks private reads and denials in both directions, including
after a default-profile switch. It uses `http://127.0.0.1:8080` as a third, ungranted
origin on the existing test server and checks the exact consent-only API and native
fetch. Finally, it revokes the first site's access through the side panel, checks
its next captured fetch is denied, and verifies the second site's reads still work.
The test has its own fresh browser context and creates all its own profiles and
grants; it does not depend on another spec's state or change shared pod data.

`permission-surfaces.spec.ts` covers populated grant rows (collapsed, expanded, and
revoke confirmation) and form-fill preview cards (unchecked and checked) at 375, 768,
and 1280 pixels in both light and dark themes. It signs in and grants access through
the real extension flows against the seeded local server. Each state checks document
and container horizontal overflow, attaches a full-page screenshot, and runs browser
axe WCAG A/AA checks with colour contrast explicitly enabled. Contrast must produce
passing results with no violations or incomplete contrast checks. The preview is
cancelled after checking, leaving the site's form untouched.

`formfill.spec.ts` checks anonymous denial for all three private address records,
then compares the exact telephone suggestions and written fields after each account
and category choice. Reloading during review requires fresh consent.
`formfill-visibility.spec.ts` exercises changes between selection and individual writes,
replaced controls, focus changes, nested frames and forms in scroll containers.
Playwright opens the context menu with a trusted right-click and delivers the worker's
trigger directly because the native menu is outside the page.

`surfaces-a11y.spec.ts` checks the sign-in form's address field and button in
the popup and side panel at the same three widths in both themes. It also covers the
popup with two accounts and a populated consent window. Fallback initials under
a loaded account photo cannot be measured for contrast, so the spec first proves the photo
covers them, leaves them out of that scan, and then measures them with the photos blocked.
It also opens the settings page from the popup's Settings button by keyboard.

`save.spec.ts` saves a bookmark, a recipe and an event from pages served at real https
addresses, reads each back with the matching package or the Suite calendar's parser using a
separate sign-in (`setup/owner-fetch.ts`), undoes one, and checks that the page saw nothing.
Native menus and the global shortcut are outside the page, so the spec delivers their
events to the worker. Each seeded pod's `.meta` marks it as a storage
(`setup/templates/pod/base/.meta`), as hosted providers do.

`sign-in.spec.ts` signs in with only a provider, then runs a provider on this computer that
signs people in as someone else's account and checks that nothing is stored.

`carry-on.spec.ts` closes the popup when the provider's window opens, as Chrome does, and checks
what the person finds after signing in, cancelling, or signing in again half way through a save.

`screenshots.spec.ts` is skipped unless `CAPTURE_STORE_SCREENSHOTS=1` is set. With it, the
spec rewrites the five 1280 by 800 pictures in `docs/store-listing/screenshots/` from the
two seeded accounts, with generated monogram avatars, then the promotional pictures and the
toolbar icons. The local addresses are swapped for example ones first.

`ordinary-pages.spec.ts` checks what the extension leaves alone: signed out, no form-fill script,
no menu item and no worker wake; after signing in, open pages gain the fill button without
moving; after signing out, it goes.

`everyday.spec.ts` drives the short everyday steps at real window sizes: the main button of the
save, consent and form-fill windows stays in view, signing in again keeps an interrupted save,
the popup leads to the access list, and a site can ask before anyone has signed in.

`suite-chat.spec.ts` and `suite-drive.spec.ts` run the production Suite build
(`setup/suite-server.ts`) on the extension's account. The chat spec sends an invitation to an inbox
on another origin and checks that it arrives without the account's credentials. Its pod is served
over https (`startHttpsPod()` in `setup/css-server.ts`), which needs `openssl` on the path.

Set `EXTENSION_DIR` to test another unpacked build. CI sets it to the unpacked store zip.

To run just these browser checks (also included in the normal E2E command):

```sh
pnpm --filter @jeswr/app-extension run test:e2e -- permission-surfaces.spec.ts
```

On runners with a read-only home directory, Chromium can fail before any test with
`chrome_crashpad_handler: --database is required`. The launches disable crash
reporting and Breakpad; if the error persists, give Chromium a writable config
directory (without changing where Playwright finds the installed browser):

```sh
mkdir -p /tmp/solid-extension-chromium-config
XDG_CONFIG_HOME=/tmp/solid-extension-chromium-config npm run test:e2e
```

Likewise, if npm's default cache is read-only, set `npm_config_cache` to a writable
directory when installing and running the suite.
