<!-- AUTHORED-BY Claude Fable 5.2 -->
# Solid Browser Extension: what is built, and what is left

This document describes the extension as it stands in `apps/extension` of the `solid-sdk`
workspace. The [README](README.md) is the reference for the public API and for behaviour in
detail; [manifest permissions](docs/manifest-permissions.md) gives the reason for each
permission and trusted message; the
[shared-replica architecture](docs/design/shared-replica-architecture.md) is a design record
whose unbuilt parts are listed under [Follow-ups](#follow-ups).

## Architecture

```text
Page (MAIN world) <-> Content script (ISOLATED) <-> Service worker
    inject.ts          content-script.ts            service-worker.ts
                 postMessage                 chrome.runtime
```

The worker owns sign-in, credentials, grants and replica access. Page code receives only
token-free responses. The ISOLATED bridge stamps the real page origin, and the worker
checks that stamp against Chrome's attested sender before it authorises anything.
Extension pages (popup, side panel, consent window, form-fill preview, settings page) talk
to the worker over `chrome.runtime`, and each trusted message checks which page sent it.

| Path | Responsibility |
|------|----------------|
| `src/background/auth-flow.ts`, `client-id.ts`, `client-id-template.ts` | Solid-OIDC authorization code + PKCE + DPoP through `chrome.identity.launchWebAuthFlow`; the choice of client identity |
| `src/background/core/profile-store.ts`, `src/background/profile-db.ts` | Up to eight profiles; each profile's tokens and non-extractable DPoP key committed together in worker-owned IndexedDB |
| `src/background/session-store.ts` | Settings (`clientIdMode`), recent-account display data, page-declared client IDs and the grant tables in `chrome.storage.local` |
| `src/background/core/authenticated-fetch.ts`, `origin-policy.ts`, `dpop.ts`, `www-authenticate.ts` | The credential boundary: target-origin allow-list, header stripping, cleartext guard, DPoP proofs and the nonce retry |
| `src/background/core/requesting-origin.ts`, `origin-grant.ts` | Default-deny verification of the requesting origin; the per-origin grant bound to one profile |
| `src/background/core/class-request.ts`, `request-access-throttle.ts`, `consent.ts`, `class-grant.ts` | Request validation, the gesture requirement and rate limit, consent decisions, and pinned-target grants with mode and expiry checks |
| `src/background/core/class-resolve.ts`, `class-resolve-sai.ts`, `class-shape-trees.ts`, `class-resolve-read.ts`, `class-resolution-budget.ts`, `rdf-limits.ts` | Class resolution: the SAI rung, the Type Index rung, the confined internal reader and the request-wide budget |
| `src/background/core/class-resolve-check.ts`, `shacl-lite.ts`, `class-shapes.ts`, `class-shapes.generated.json` | Member sampling and the bounded SHACL check, with the shapes shipped in the extension |
| `src/background/core/replica*.ts` | Gated CacheStorage bytes, IndexedDB metadata and nonces, revalidation and write-through |
| `src/background/formfill*.ts`, `core/formfill-*.ts` | Form-fill data from the profile, address book and personal knowledge graph; its separate grant table |
| `src/background/global-fetch-register.ts`, `src/inject/` | The `window.solid` stub on every page; the fetch patch registered only for granted origins |
| `src/content/content-script.ts`, `src/content/formfill*` | The bridge; form-field detection, refusal rules and writing |
| `src/shared/messages.ts`, `body-codec.ts` | The token-free message protocol; binary body encoding with its size limit |
| `src/popup/`, `src/sidepanel/` | The shared account surface and profile switcher; the side panel adds the "Sites with access" manager |
| `src/consent/`, `src/formfill/`, `src/options/` | The consent window, the form-fill preview and the settings page |
| `scripts/` | `render-client-id.ts` (Client ID Document), `generate-class-shapes.ts` (shipped shapes), `dev.ts` |
| `e2e/`, `test-site/` | Playwright in headless Chromium against a local Community Solid Server and two local sites |

## Permissions

The MV3 manifest declares `storage`, `identity`, `sidePanel`, `contextMenus`, `scripting`
and `alarms`, with `<all_urls>` host access, and an `options_ui` page that adds no
permission. `alarms` wakes the worker at the earliest origin-grant expiry to unregister the
fetch patch; every request still checks expiry itself. Both content scripts match
`<all_urls>` so any page can discover the stub; the fetch patch is registered through
`scripting` per granted origin with an exact scheme, host and port. The broad matches give
discovery only. The worker's checks are the boundary.

## Sign-in, profiles and client identity

Sign-in uses Web Crypto and `jose`, with issuer and profile discovery by RDF parsing. The
manifest carries a public key, so the extension ID and its `chromiumapp.org` redirect are
fixed. `ProfileStore` holds up to eight WebIDs, each with its own token set, DPoP key and
pod settings. One profile is the default and supplies the account surface; each origin
grant binds one profile independently of the default, and a request captures its profile
id so a default switch cannot swap credentials mid-request. Refresh is single-flight per
profile and commits rotated tokens before use. Removing a profile revokes its grants and
purges its replica slices; an interrupted removal resumes on worker wake.

A page that declares its own Client ID Document with `setClientId` keeps it. Otherwise the
trusted `clientIdMode` setting decides: `dcr` (the default) registers dynamically with the
issuer, and `document` uses the published URL in `client-id-template.ts`. `document` mode
fails sign-in when that document cannot be fetched or does not name itself; it never falls
back to registration. The setting is changed on the settings page (`src/options/`), which
the popup and side panel open from their **Settings** button. The worker accepts the
settings messages only from that page, and a change applies to the next sign-in.

## `window.solid`

Every page gets a stub with `login`, `requestAccess` and `disconnect`. The stub is a plain
object, not frozen; only the `window.solid` binding is non-configurable, so a page cannot
replace it. An origin
with a live grant also gets `webId`, `fetch`, `setClientId`, `logout`, `listGrants`,
`revokeGrant` and `resolveClass`. The README gives the types.

| Member | Behaviour |
|--------|-----------|
| `webId` | The WebID of the profile bound to this origin, or `null` |
| `fetch(input, init?)` | Proxied request, gated before replica access or pod egress |
| `setClientId(clientId)` | Record this origin's Client ID Document; grants nothing |
| `login(webId)` | Start interactive sign-in; grants nothing by itself |
| `logout()` | Sign out the profile bound to this origin |
| `requestAccess({ classes, modes, purpose?, duration })` | Open consent; returns `{ ok, grants }` |
| `listGrants()` | This origin's live class grants for its bound profile |
| `revokeGrant(grantId)` | Remove one class grant and purge its replica slice |
| `disconnect()` | Remove this origin's binding and every class grant under it; needs no grant or gesture |
| `resolveClass(classIRI)` | `{ shape, targets }` for a class the origin may inspect |

Request and response bodies cross the bridge as bytes: text, `ArrayBuffer`, typed arrays,
`Blob`/`File` and `URLSearchParams` are accepted, up to 25 MiB each. `FormData` and stream
bodies are rejected by `solid.fetch` and left on native fetch by the patch.

## Grants

An origin grant is `{origin, profileId, scope: {pods, classes}, createdAt, expiresAt}` in
worker-owned storage, with class grants nested beneath it. Signing in, `setClientId` and
being a credential origin confer no access; legacy implicit grants require fresh consent.
`requestAccess` needs a user gesture, is limited to three admitted requests per origin per
minute, and requires a positive ISO-8601 `duration`. A duration longer than 365 days is
clamped to 365 days, not rejected. The consent
window shows the verified origin, a profile picker, each class with its modes, purpose and
expiry, and the resolved targets grouped by source. Each approved class becomes one grant
with its targets pinned.

A class-only origin must satisfy target membership, mode and expiry on every request,
including a cache hit. GET and HEAD need `read`, POST needs `append`, and PUT, PATCH and
DELETE need `write`; `write` covers `append` but not `read`. Instances match an exact
path; containers include descendants. Re-resolution never widens a grant. Revocation and
expiry remove the grant before purging, unregister the origin's fetch patch and make
captured functions fail on their next call. The side panel's **Sites with access** view
lists each origin with its bound account, and can show details, shorten expiry, change
the account (which clears the old scope) or revoke.

## Class resolution: the ladder

`resolveClass` and consent resolve a class to pod targets in two rungs, then check them.

1. **SAI.** Walk the WebID's registry set, data registries and data registrations. A
   registration counts when its shape tree matches the class, either through the reviewed
   table in `class-shape-trees.ts` (one entry: `vcard:Individual`) or through a SHACL
   `sh:NodeShape` with `sh:targetClass`. ShEx-only trees do not match.
2. **Type Index.** Read the public and private indexes for `solid:forClass`, following a
   preferences file only when the profile lacks a usable private index link.
3. **Check.** Sample up to eight RDF members of each container, newest first, and read
   instances directly. A member must carry the class as `rdf:type` and validate against a
   shape: the one the SAI rung found, else the shape shipped for the class, else the type
   evidence alone. Targets come back `conforms`, `mixed`, dropped or `unchecked`.

The shipped shapes are a projection of the federation sector SHACL in
`packages/solid-federation-vocab/sectors`, currently for `media:PlaybackEvent` only.
`health:Observation` is refused: Home's "Add manually" form and `@jeswr/solid-health-diary`
write that class without the sector MUSTs, so the shape would drop real data.
`scripts/generate-class-shapes.ts` writes
`class-shapes.generated.json`; it keeps only the MUST constraints one sampled document can
decide, so a projected shape never rejects data the sector shape accepts.
`test/class-shapes.test.ts` compares the file byte-for-byte with a fresh render and pins
that each shape compiles in `shacl-lite` with no unsupported constraint.
`test/class-shapes-writers.test.ts` runs the suite's real writers of each shipped class
through the check, and pins the writers that keep `health:Observation` out.

`http://www.w3.org/ns/pim/space#Storage` is a built-in class. It skips both rungs and the
check, and resolves to the profile's `pim:storage` roots as containers. Consent labels it
"Full access to your pod" and never preselects it.

One budget spans all classes and rungs of a request: 128 document reads, 10 seconds, three
redirects per document, 1 MiB per body and 50,000 quads per document, with tighter SAI
caps. Exhaustion keeps what was found, as unchecked. Internal reads are confined to
allowed documents, omit credentials off the pod origins, and never enter the replica or a
page response.

## Shared replica

Granted reads go through an extension-owned replica: bytes in CacheStorage, metadata and
DPoP nonces in IndexedDB, keyed by WebID and grant scope. Cached reads revalidate, and
every hit passes the access gate again. Writes go straight to the pod. Sign-out and
profile removal purge before anything else is served.

## Form-fill

On a recognised contact or address form the person asks for a fill from a field button or
the context menu, reviews the exact values in an extension-owned preview, chooses the
categories and confirms. Nothing is filled on page load and nothing is submitted.
Form-fill consent is separate from API consent, in its own `solid:formfill-grants` table.

Detection reads `autocomplete` tokens first and English label and name heuristics second.
It walks open shadow roots up to eight levels deep and never enters a closed root.
Passwords, payment fields, one-time codes, `autocomplete=off`, hidden and uneditable
controls, non-HTTPS pages (loopback excepted) and cross-origin frames are refused, and
every refusal rule is checked again when the values are written. A text input marked
`autocomplete="country"` receives the ISO 3166-1 alpha-2 code. `address-line3`,
`tel-national` and `tel-country-code` are filled when the stored data states them.

The address comes from the profile and linked address book, or only from a personal
knowledge graph at `private/pkg/` when a declared storage holds one. The reader in
`core/formfill-pkg.ts` is a vendored copy of the `@jeswr/pkg-memory` belief rules, pinned
to the package by a drift test.

## Build and verification

The app is a member of the pnpm workspace, on Node.js 24. From the repository root:

```bash
pnpm install --frozen-lockfile
pnpm turbo run build --filter=@jeswr/app-extension   # workspace dependencies, then webpack
pnpm --filter @jeswr/app-extension run gate          # Biome, tsc, Vitest, webpack
pnpm --filter @jeswr/app-extension run test:e2e      # build, then Playwright on a local server
```

Webpack compiles nine entries: service worker, popup, side panel, content bridge, inject,
fetch patch, consent, form-fill preview and settings. The build first renders the Client
ID Document from its template and the manifest key.

The unit suite stubs `fetch`, `chrome.*` and storage. Coverage is gated per file: every
module under `src/background/core`, `src/shared/body-codec.ts`, `src/content/formfill` and
`src/shared/formfill-values.ts` must reach 100%, except seven files whose named
unreachable branch is recorded beside its measured threshold in `vitest.config.ts`. A new
core module joins the gate without a config change.

Playwright runs headless Chromium with the unpacked extension against an in-memory
Community Solid Server on port 3000 and test sites on ports 8080 and 8081, never a live
service. `surfaces-a11y.spec.ts` and `permission-surfaces.spec.ts` run axe with contrast
and reflow checks at three widths in both themes over the popup, profile switcher,
consent window, grant rows and form-fill preview. `screenshots.spec.ts` writes the five
store-listing captures when `CAPTURE_STORE_SCREENSHOTS=1` is set, and is skipped otherwise.

In CI, `.github/workflows/gate.yml` runs lint, typecheck, unit tests and build with the
rest of the workspace. `.github/workflows/extension.yml` builds the extension's
dependencies and the suite's production build, installs Chromium and runs the e2e suite,
including the proof that the suite's Drive app works on the extension session.

## Follow-ups

These are the gaps that remain. Work is tracked in the suite tracker, not here.

| Item | State | Needs a maintainer decision |
|------|-------|-----------------------------|
| Hosting the Client ID Document | No workflow in this repository publishes it, and the URL still names the old standalone repository's Pages site. `document` mode fails sign-in until it is published. | Yes: where it is hosted. The URL is the OAuth client identity. |
| More shape-tree mappings | The reviewed table has one entry. | Yes: which shape-tree IRIs are canonical for the suite's classes. |
| More shipped shapes | One class has one. A class joins the table only if its projected shape compiles with no unsupported constraint and every suite writer of the class satisfies it. `health:Observation` waits on Home's manual form and the health diary's symptoms. | No |
| ShEx-only shape trees | Not parsed; such registrations do not match. | No, but a ShEx parser in the worker is a large dependency. |
| WebSocket invalidation and an offline write queue | Not built. Writes are synchronous write-through. | No for invalidation; the queue is deferred by the design. |
| Retiring the vendored PKG reader | Needs a browser-safe read-only entry point in `@jeswr/pkg-memory`. | No |
| Form-fill languages | Label heuristics are English only. | Yes: which languages. |
| Form-fill tokens outside the two categories | `bday` and `url` would need a new consent category; name parts and `tel-*` parts the stored data cannot supply exactly stay refused. | Yes for a new category. |
| Wider e2e | Only Drive is proven on the extension session; change-account and expiry controls in the grants manager are unit-tested only. | No |
| Other browsers | Chromium only. | Yes |
| Chrome Web Store submission | Listing text and captures are drafted in `docs/store-listing/`. | Yes |
