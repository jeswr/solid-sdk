<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Claude Opus 5.6 -->
# Permission justifications and data declarations

Answers for the privacy forms of the Chrome Web Store and Microsoft Edge Add-ons. They cover every
permission in [`src/manifest.json`](../../src/manifest.json); `pnpm run package:store` fails when
one is missing here or named here without being asked for. The reasoning behind them is in the
[permission rationale](../manifest-permissions.md). Only the publisher can make the certifications.

## Single purpose

Connect your browser to your own Solid pod: save what you find on the web to it, and choose what
each site can use from it.

## Permission: `storage`

Remember account display details, recent accounts, preferences, application identifiers,
temporary sign-in setup, and the user's site-access decisions. Each access decision binds
one exact site to one account and the approved data, actions, and expiry. Sign-in tokens and
non-exportable private security keys are kept separately in the worker's account IndexedDB,
outside web pages. Browser session storage also keeps unfinished save forms and undo copies.
Local storage keeps pages the user asked to save while their pod was unreachable, along with
the account they chose. Only that account can send them. Signing out or removing the account
clears its unfinished saves. No records go to a developer service.

## Permission: `identity`

Open the user's chosen Solid identity provider in the browser's sign-in window and receive the
redirect back to the extension using `chrome.identity.launchWebAuthFlow`. This completes
sign-in and lets the worker obtain the selected account's tokens. It does not request the
user's browser account or read the password entered at the Solid provider.

## Permission: `sidePanel`

Provide the account controls and “Sites with access” manager in a persistent side
panel. Users can manage profiles, inspect site access, shorten expiry, change a site's
account, and revoke access while keeping their current page open.

## Permission: `contextMenus`

Add the “Open Solid side panel” item to the extension toolbar icon's context menu. This
opens the persistent account and access manager. The ordinary toolbar click opens the
quick account popup. While someone is signed in it also adds “Fill from pod” to the context menu
of editable fields on https pages; the click is routed only to that tab and frame, and opens the form-fill review
window. On web pages it adds “Save page to your pod”, “Save link to your pod” and “Save selection
to your pod”, which open a form the user checks before anything is saved.

## Permission: `scripting`

Register the packaged page-fetch integration only on origins the user has explicitly
approved. Each dynamic registration matches one exact scheme, hostname, and port, in the
top frame. The worker updates these registrations when access changes, expires, or the
worker starts. It removes registrations when access ends. The worker independently checks
the current grant on every request, including calls saved by an already-open page.

While someone is signed in, register the packaged form-fill script on http and https pages, and
add it to pages already open at sign-in. It offers a button on contact and address fields. Signing
out removes it, so pages are not inspected for people who are not using the extension.

Also read the current page once when the user opens the save form for it: its description,
selected text, and any recipe or event details it publishes for search engines. The reader is
packaged code, runs in the isolated world of the top frame, and changes nothing in the page.

## Permission: `alarms`

Wake the worker when the earliest site-access grant expires so it can remove the site's
registered integration and clear access in open pages. Every data request also checks
expiry itself, so a delayed alarm cannot extend access.

## Host permission: `<all_urls>`

Connect to the Solid account, identity provider, and pods chosen by the user. Those servers
can be on arbitrary domains and cannot be listed in advance. The worker needs cross-origin
access for account and provider discovery, sign-in and token renewal, public application
identity documents, profile information, and approved pod reads and writes.

The manifest also loads a small packaged consent interface and its message bridge on web
pages so a new site can ask for access. Before approval it exposes only sign-in and access
request functions, without an account address or authenticated fetch, and leaves the page's
native fetch unchanged. Approval binds that exact site to one account and data scope. The
worker checks the browser-verified sending origin, the live grant, and the allowed destination
before accessing cached data or sending a request. Unrelated pages cannot use the host
permission to obtain another account's data or credentials.

Both of those run in the top frame only, and on a site without access they send nothing to the
worker. The separate form-fill script runs only while someone is signed in. It also runs in
subframes, so that a field inside one can be filled, but only on HTTPS pages (and on this
computer's own addresses) and in frames with the top page's origin; cross-origin frames are
refused. It receives no profile values until the user approves them in the extension's review window.

No `tabs` permission is requested. Existing host access supports the tab-origin checks
needed to send access updates only to the relevant pages. There are no optional permissions
in the current manifest.

## Remote code

**No, I am not using remote code.**

All executable extension code and bundled dependencies ship in the extension package.
Remote account documents, sign-in metadata, application identity documents, pod resources,
and profile images are treated as data. They are not downloaded scripts or evaluated code.
The extension has no remote script loader or remote code updates outside the browser's normal
extension update mechanism.

## Data-usage disclosures

Use these disclosures alongside the [privacy policy](privacy-policy.md). The fact
that data stays local or travels directly to user-chosen services must not be presented as
“no user data handled.”

| Form data type | Disclosure and use |
|---|---|
| Personally identifiable information | Account addresses, display names, profile photo addresses, and user-chosen account labels support account selection. An approved site sees only the account bound to its grant. When the user asks to fill a form, the extension reads their name, email address, phone number, organisation and postal addresses from their own profile and address book (where their pod has a personal knowledge store, it reads every fact in that store inside the extension to decide which postal address is current, uses only that address, and discards the rest), shows them for review, and writes only approved values into that page. Choosing Fill shares those values with the website. The values are not stored or sent to the developer; remembered per-site choices (which kinds of detail were allowed, not the values) are kept until sign-out or profile removal. |
| Authentication information | Account tokens and non-exportable security keys stay in worker storage. Sign-in exchanges go to the chosen provider; authenticated data requests go to approved pod destinations. Websites never receive tokens or private keys. The extension does not store passwords. |
| Web history | The extension keeps site origins and resource addresses in access decisions, application mappings and cache metadata. During a browser session it keeps draft addresses, bookmark undo copies, and addresses and tags used for duplicate checks and suggestions. Addresses of pages the user asks to save offline can remain locally across browser sessions until saved, removed or signed out. The extension does not record general browsing history. |
| Website content | The extension handles pod data requested by approved apps, may cache it locally, and returns permitted results to those apps. To offer form filling, it inspects labels, autocomplete hints, accessible names, field names, IDs and placeholders locally while someone is signed in. It does not read values typed on websites. It fetches profile data for filling only on request. The save form reads a chosen page's address, title, description, selected text and published recipe or event details. It keeps drafts and edits in memory for the browser session. On Save, the extension writes only to the chosen pod. If offline, it can keep the content on the device until it is saved or removed, or the user signs out. |
| Location | Leave unticked. The extension never works out where anyone is. A postal address the user keeps in their own profile is disclosed under personally identifiable information. |
| Personal communications | Leave unticked. Not read or collected. |

The extension has no dedicated collection of health, financial, payment, location, personal
communication, or general interaction/activity data. A user-selected pod resource can
itself contain sensitive information in these categories; the extension passes it between the pod
and the site the user approved, and does not look for it.

There is no analytics, advertising, or developer collection endpoint. Recent-account
metadata can remain after logout or profile removal; uninstalling removes all local
extension data. Profile removal deletes that account's credentials, access, and cached
pod data. Revoking a site's access deletes the cached data for that access; an item the
browser fails to delete stays indexed and is deleted at the profile's next sign-out or
removal. These retention details match the privacy policy.

## Certifications

The publisher makes these. The code supports each of them as of 24 December 2026:

- User information is not sold or passed to third parties beyond the exchanges needed to
  provide the connections and sharing the user chooses.
- Information is used and shared only to deliver this extension's stated single purpose.
- Information is never used or shared to assess creditworthiness or make lending decisions.
