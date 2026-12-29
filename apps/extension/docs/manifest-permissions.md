<!-- AUTHORED-BY Codex GPT-6 -->
# Manifest permissions — rationale (EXT-05)

The host permission enables worker egress to user-chosen Solid servers. Explicit origin
consent, independently checked by the worker, controls which pages can use that egress.

## Permissions

| Permission | Purpose |
|---|---|
| `storage` | Settings, recent accounts, client IDs, transient PKCE parameters and separate `solid:origin-grants` / `solid:formfill-grants` tables. Session storage holds unfinished save forms, undo copies, duplicate checks and tag suggestions. Local storage keeps pages waiting to be saved and records interrupted sign-outs. The extension restricts local storage to trusted extension contexts with `storage.local.setAccessLevel`. The origin table contains `{origin, profileId, scope: {pods, classes?}, createdAt, expiresAt?}` with class grants under their parent. Tokens and non-extractable DPoP keys remain in worker-owned profile IndexedDB. Legacy implicit grants do not authorize access. |
| `identity` | Solid-OIDC authorization-code + PKCE through `chrome.identity.launchWebAuthFlow`. |
| `sidePanel` | The persistent account surface and its “Sites with access” grants manager. |
| `contextMenus` | The toolbar's “Open Solid side panel” menu entry, “Save page / link / selection to your pod” on web pages, and, while someone is signed in, the “Fill from pod” entry on editable controls of https pages. Form-fill clicks are routed only to the clicked tab and frame. |
| `scripting` | Register the MAIN-world fetch-patch entry only for explicitly granted origins, with one exact `scheme://host:port/*` match per origin (including explicit default ports), no wildcard hosts or schemes, top frame only. Register `content/formfill.js` for all http(s) frames while someone is signed in and add it to tabs already open (`src/background/formfill-register.ts`); remove it at sign-out. Also read a page once, in the isolated world and top frame, when the person opens the save form for it. Reconcile on worker wake, install/update, grant changes, and expiry. Remove the legacy `solid-main-world-inject` all-origins registration. |
| `alarms` | Wake the worker at the earliest origin-grant expiry to unregister scripts and clear page capabilities. Alarms are a cleanup mechanism: every request independently checks expiry, even if the alarm is late. |

## The build with agent sign-in

`pnpm run build:agent` writes `dist-agent/`, which also has "Share this sign-in with my agent".
It adds the two permissions below. The default build and the store packages have neither the
permissions nor the feature, and `scripts/store-package.ts` refuses a package that asks for them.

| Permission | Purpose |
|---|---|
| `nativeMessaging` | One worker-owned port to `org.jeswr.agent_vault`, whose registration pins this extension ID. Only the popup can call the worker seam; content-script/page senders refuse. Display metadata and capture acknowledgements return; credentials never do. |

`optional_permissions: ["cookies"]` enables the optional sign-in sharing feature only
on demand. Every popup load checks cookie access before tab/site validation. A surviving
grant or failed check blocks review, permission requests and native messages. Its warning
remains visible on load failures, including withheld sites. The warning's **Remove cookie
access** button calls `permissions.remove({ permissions: ["cookies"] })` and verifies absence
with `contains` before enabling sharing. Failed removal or verification keeps sharing blocked
and directs the person to remove it from Chrome's extension settings. Review rechecks absence:
a capture must start without cookie permission, and cleanup must return to that state.
Before contacting the native host, and again on Review, the worker checks
`chrome.permissions.contains({ origins: [origin] })` using the selected site's exact
scheme/hostname/port pattern. Withheld site access (Chrome's "On click" or "On specific sites")
refuses capture without a permission request or native message. The person must allow the
extension on this site through Chrome's own extension menu first, then try again.
Capture never requests or removes an origin. Required `<all_urls>` remains unchanged; requesting a withheld required host
could promote it to persistent access that Chrome would refuse to remove.
The worker owns one exclusive capture lease across all popups, with one async mutex for
acquisition, validation, native requests and cleanup. A competing popup gets "Another sharing
is in progress" without a permission request or native message. Review validates the CURRENT
active tab against the lease's tab/origin and checks existing host access before arming the
popup's **Allow cookies and review** button. Its click requests only
`{ permissions: ["cookies"] }` synchronously inside the user gesture. After the prompt the
worker rechecks tab/origin and host access before `beginLogin` or cookie reads. It renders
only site/count/persona metadata in the popup. Confirmation verifies the lease requested
cookies, the grant is present, and tab/origin and host access still match, then reads a fresh
exact-origin snapshot and sends it only when its count still matches the review.

Cookie access lasts only for that exclusive review/confirmation lease, which expires after
two minutes. Success, native-host failure, denial, cancellation, timeout and popup port
disconnect enter worker-owned cleanup: remove only `cookies`, then verify absence with
`permissions.contains` before returning to idle. Host grants remain unchanged. Cancel
invalidates pending work immediately and terminal views never move backwards. Unresolved
prompts fence new captures after the lease ends until their result or late grant is cleaned,
so an old grant cannot become a new lease's authority. If Chrome never reports a closed
prompt's outcome, sharing stays blocked for that worker lifetime.
Removal rejection or unconfirmed absence produces a visible warning alongside the actual
outcome and blocks further sharing until removal is verified; worker cleanup failure sets a
toolbar `!` badge. A surviving cookie grant blocks sharing on every popup load.

Optional `cookies` is extension-wide while held because of existing host access. The worker's
exact-origin cookie query and filtering, review and separate confirmation remain mandatory.
Parent-domain cookies require explicit vault configuration and public/private suffix checks.

The native host checks a public extension-ID argument and rejects TTY stdin/stdout;
neither authenticates a hostile same-OS-user process. Such processes are explicitly outside
the threat model because they can read the vault store/key directly. There are no
code-signature checks, matching other local credential tools without them. Every accepted
capture has vault origin `browser-capture` and a pending "New sign-in from browser" entry
that the host can list for a later agent approval UI.

No `tabs` permission is requested. Existing host access permits tab-URL visibility for
scoped state broadcasts. Each tab receives only its bound profile's WebID; other tabs
receive null. The worker revalidates each tab's URL origin immediately before sending to
the top frame. Tab messages include the intended `origin`; the ISOLATED bridge drops a
message unless it equals its own `location.origin`, closing navigation races during delivery.
Switching the default profile does not change origin bindings.

Saving pages added no permission. `commands` (the Alt+Shift+S shortcut) is a manifest key, not a
permission; the page's address and title come from existing host access, and Chrome withholds them
for its own pages.

## `host_permissions: ["<all_urls>"]`

The worker discovers arbitrary user-chosen WebID, pod and issuer origins and performs
cross-origin discovery, token exchange/refresh and authenticated resource access. These
hosts cannot be enumerated at installation. The broad host permission does not grant
web pages access to any profile or pod.

The worker enforces these boundaries before cache access or egress:

- The ISOLATED bridge overwrites any page-supplied origin with `window.location.origin`.
  It also reads transient user activation itself. The worker requires agreement with
  Chrome's sender origin/URL; mismatched, opaque and missing anchors fail closed.
- A live explicit origin grant selects exactly one profile. Login, a client-ID declaration,
  a pod/issuer origin, a default-profile switch, and standalone legacy class records do not
  grant a page access. Removed/signed-out profiles cannot supply credentials.
- Credential targets must be in both the profile's allowed-origin set and the parent
  grant's pod scope. Nested class grants additionally enforce pinned targets, mode, WebID
  and expiry. A child cannot bypass an absent, revoked or expired parent.
- Page-supplied `Authorization`/`DPoP` headers are stripped. Tokens attach only to approved
  profile credential origins, never the token endpoint, never remote cleartext HTTP.
- Foreign targets are permitted only on the calling app's own origin without Solid
  credentials. A declined automatic diversion returns a sentinel, with no worker network;
  the page performs its own native fetch with normal CORS semantics.

Revocation unregisters future injections, cancels pending profile operations and purges
that origin's replica slice. Existing pages also lose their privileged API/patch on the
state broadcast. A captured function remains subject to the worker gate on its next call.
Grant expiry is checked before serving cached bytes, before egress and before returning
results. Registration failure does not confer authority.

## Manifest content scripts: `["<all_urls>"]`

The ISOLATED bridge and MAIN-world **stub** remain available on arbitrary pages so a new
app can request consent, in the top frame only. On an ungranted page neither asks the worker
anything, so ordinary pages never wake it. Without an origin grant `window.solid` has only `login` and
`requestAccess`, plus the credential-free DOM presence marker/event. There is no `webId`,
`fetch`, client-ID setter, logout or class-management API, and native `window.fetch` is
preserved. The stub enables these capabilities only after a grant-backed state response.
The dynamic registration is scoped to granted origins, never `<all_urls>`.

Presence and page-side capability state are cooperation signals, not authentication:
a page can spoof messages to its own MAIN-world scripts, but cannot mint an origin grant,
select a different profile's credentials or bypass worker enforcement.

## Trusted management seam

Only browser-attested extension contexts may list origin grants (`SOLID_ORIGIN_GRANTS_LIST`),
revoke (`SOLID_ORIGIN_GRANT_REVOKE`), shorten expiry (`SOLID_ORIGIN_GRANT_EXPIRY`), or change
profile (`SOLID_ORIGIN_GRANT_PROFILE`). Mutations name the exact `origin`; expiry uses an
epoch-millisecond `expiresAt`, profile changes use `profileId`. Profile rebinding clears the
old pod/class scope and cached slice; fresh class consent is required for data access.
The consent picker resolves and displays each profile's own targets, never transfers the
previous profile's targets.

## Settings page (`options_ui`)

`options_ui` declares `options/options.html`, opened in a tab from the **Settings** button on
the popup and side panel (`chrome.runtime.openOptionsPage()`), the extension's entry on
`chrome://extensions` or the toolbar icon's menu. It adds no permission, no host access
and no web-accessible resource; the manifest has no `externally_connectable`, and the
worker registers no external-message listener, so no web page or other extension can
message it.

The page sets the trusted `clientIdMode` (`dcr`, the default, or `document`) through
`SOLID_SETTINGS_GET` and `SOLID_SETTINGS_SET_CLIENT_ID_MODE`. The worker accepts both only
when Chrome attests this extension's id, its exact `chrome-extension://<id>` origin and the
settings document's URL, in the top frame of a tab showing that page. A content script
(page origin), another extension, a web page and every other extension page, including
the popup, side panel and consent window, are refused. The value must be one of the two
modes. A change writes only `solid:client-id-mode`: it is read by the next sign-in, and
signed-in profiles keep the client identity stored in their session. `document` mode
fails sign-in until the hosted Client ID Document is published; it never falls back to
dynamic registration.

Chrome's [content-script registration](https://developer.chrome.com/docs/extensions/reference/api/scripting#method-registerContentScripts)
and [match-pattern documentation](https://developer.chrome.com/docs/extensions/develop/concepts/match-patterns)
describe the browser API; the worker's canonical-origin comparison remains the authority.

Dynamic registrations always specify a port: HTTPS uses `:443` and HTTP uses `:80` when
its canonical origin omits the default port. Chrome treats an omitted pattern port as a
wildcard, so `https://app.example/*` would also inject into `https://app.example:8443`.
An explicit default port also matches port-less URLs; no wildcard-port fallback is needed.
This follows Chrome's [port matching documentation](https://developer.chrome.com/docs/extensions/develop/concepts/match-patterns)
and Chromium's [`ExtensionURLPatternTest.Match17`](https://chromium.googlesource.com/chromium/src/+/main/extensions/common/url_pattern_unittest.cc),
which checks default-port matching and rejection of alternate ports. Unit regressions model
these port semantics for HTTPS, HTTP, custom ports and IPv6, including replacement of old
wildcard-port registrations on wake.

## Form-fill consent

`solid:formfill-grants` stores `{origin, profileId, categories: ('contact'|'address')[],
createdAt, expiresAt?}` independently of origin/API grants. These records authorize no
`window.solid` access and do not register the MAIN-world fetch patch. Removal/sign-out
revokes the profile's form-fill records; expired or malformed records cannot select a profile.

Form-fill data is read by the worker only: the public profile without credentials, then
authenticated GETs confined to the profile's pod origins. Those are up to eight documents
the profile links, and, for address, the personal knowledge graph under each profile
`pim:storage` (at most four): `private/pkg/`, `private/pkg/mcp/` and every immediate
`<uuid>.trig` member, whatever it is about (at most 512 resources, 4 MiB and 10 seconds;
never a URL a listing or fact supplies, never a redirect). Only the chosen address is
used; nothing read is stored. When the graph cannot be read in full, the preview receives
a reason code (`addressNotice`: `unreadable` or `over-budget`) and no address.

While someone is signed in, the ISOLATED form-fill script runs in all HTTP(S) frames so an editable context-menu click can be
routed by `frameId`. The worker derives the requesting origin from Chrome's sender origin
and document URL, cross-checks the tab's top origin, and refuses opaque, insecure and
cross-origin frames before loading data. The content script also refuses locally and
rechecks each control at write time. The MAIN-world stub receives no form-fill messages.

The closed-shadow field button requires a trusted click or Enter/Space. Both triggers
open `formfill/preview.html` in extension chrome, with category checkboxes, a profile
picker and optional remembering. Every fill requires an explicit preview decision;
remembered categories only preselect checkboxes. Only the extension's preview may read
pending values or decide. Cancel, OS close, closing the requesting tab, or navigating it to
another origin returns no values. Discovery has a 30-second loading timeout before opening
the preview; review has only a 24-hour safety cap. Same-origin navigation keeps it open.
The response stays on the original content-script request channel, checks the current
site and profile again, and includes only requested values in approved categories.
Counts are reported after writing, without values or persistent telemetry.

Public profile discovery uses `credentials: 'omit'`. Private documents must be explicitly
linked from that profile and reside on its pod origins (the issuer is not added separately).
The existing authenticated fetch provides DPoP; redirects are errors. No values are stored
in page-accessible storage. Chrome's [context-menu API](https://developer.chrome.com/docs/extensions/reference/api/contextMenus)
provides the clicked frame, and its [storage API](https://developer.chrome.com/docs/extensions/reference/api/storage)
provides the trusted-context access level.
