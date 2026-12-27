<!-- AUTHORED-BY GPT-6.3 Astra -->
<!-- AUTHORED-BY GPT-6.1 Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->
# Pod Migrator

An experimental React 19 app for copying a Solid pod and reviewing how permissions translate between providers. Source files remain in place. The migration engine enforces the permission checks; the UI requires an explicit choice for every decision, then a confirmation that the plan was reviewed, and blocks any abort selection. Changing a choice clears the confirmation.

The Suite links here from Settings, under Export, and from its list of apps. It is a separate app because it holds two signed-in accounts at once.

Use a secure browser with site data enabled. The app checks for required storage, locking and cancellation features before sign-in. It groups items without `Map.groupBy` and can combine sign-out and request cancellation on browsers missing `AbortSignal.any`.

Two independent `@jeswr/pod-auth` sessions use `@jeswr/app-session` for restore, sign-in UI,
remembered accounts and explicit issuer choice. Source pod and Destination pod each render the
shared two-step SignInCard; the destination's form appears once the source is connected. Each page-lifetime core has its own popup callback
(`<base>callback/source/` or `<base>callback/target/`) and its own credential namespace, derived
by pod-auth from the client ID and redirect URI. The app starts one
sign-in at a time. A session that expires during a run opens its own sign-in window, so both
sessions keep their sign-in elements on the page after the cards are hidden.
Signing out of one account leaves the other signed in. Storage comes from the authenticated
WebID subject’s `pim:storage`, with a required choice when several roots exist. A profile that
names none falls back to the storage pod-auth found to hold the WebID document. Swapping
direction keeps each account bound to its original credentials.

Each connection detects the storage implementation separately from its access-control language.
An HTTPS storage hostname under `*.inrupt.com` at the default port establishes ESS; CSS and NSS
require a successful storage-root response with an exposed `X-Powered-By` header identifying
`Community Solid Server` (optionally `/version`) or `solid-server/version`. Detection tries HEAD,
then GET if the header is unavailable or HEAD is unsupported. The login issuer, including
`https://login.inrupt.com/`, cannot identify the storage implementation: an Inrupt account may
own a pod hosted elsewhere. Without storage evidence the implementation stays unknown, and
ACP targets are blocked until CSS or ESS semantics can be established.

From the workspace root, with Node 24 on PATH:

```sh
export PATH=/opt/node24/bin:$PATH
pnpm --filter @jeswr/app-pod-migrator dev
pnpm --filter @jeswr/app-pod-migrator lint
pnpm --filter @jeswr/app-pod-migrator typecheck
pnpm --filter @jeswr/app-pod-migrator test
pnpm --filter @jeswr/app-pod-migrator build:pages
# Other deployments:
APP_ORIGIN=https://migrate.example APP_BASE_PATH=/ pnpm --filter @jeswr/app-pod-migrator build
```

The public deployment is [GitHub Pages](https://jeswr.github.io/solid-sdk/pod-migrator/).
`build:pages` sets `APP_ORIGIN=https://jeswr.github.io` and
`APP_BASE_PATH=/solid-sdk/pod-migrator/`. Publish `dist/` at that base path; builds remain
uncommitted. For another host, set its HTTPS origin and an absolute base path ending in `/`.
Environment fields resolve independently, preferring shell values, mode-local files, mode
files, `.env.local`, then `.env`; empty values do not hide a lower-priority setting.

Vite uses the same base for assets, the app icon, sign-in routing, and the Client Identifier
Document at `<origin><base>clientid.jsonld`. The document's `client_id` is its exact URL and it
registers only `<origin><base>callback/source/` and `<origin><base>callback/target/`.
Both callbacks are standalone popup pages that post the full callback URL to the opener,
with the deployment's exact origin as target. They never load the app or start a restore.
The dev server serves the same documents; builds emit both callback directory entries and
an application `404.html`. Vercel serves callback files outside the SPA rewrite.
Set `APP_ORIGIN` to the deployment's HTTPS origin for production. Dynamic client registration
and insecure loopback authentication require both a development build and a loopback page host;
a production bundle on localhost does not enable either. Migration storage roots retain their
HTTPS-only policy.

The app uses shared app-shell light/dark/system themes. The flow is old pod → new pod → options → plan → move → result. The options ask first whether the person is leaving the old pod.

Leave the folder blank to copy to the top of the new pod, or type one folder name. The page shows its full address before planning. You can also paste an existing folder address in that pod ending in `/`. The two pods must be separate.

A new plan preselects informational items. A resumed plan also restores earlier answers that are safe to reuse. Items with the same question and options can be answered together or one at a time. The details include the explanation and the original Turtle rule. “Use all suggestions” answers the open questions. Before you start, the plan says how many files will stay behind. The plain wording is in `src/ui/report-words.ts`.

### Leaving the old service

The options ask “Are you leaving this service?”. A pod or WebID under `inrupt.com` preselects “Yes, I’m leaving it”. The app says nothing about any service’s future. That choice:

- turns on link updates (`src/engine/rewrite.ts`). Named nodes and `xsd:anyURI` literals under the old root move to the planned new address, in every RDF type fetch-rdf reads. A file whose links are all relative keeps its exact bytes; a changed Turtle or TriG file keeps its prefixes but loses its comments, which the option says. In JSON-LD only the address strings change: the result must state the same graph as the update asks for, or the file is copied as it was. The old WebID stays as it is unless the next option is on, also when it is inside the old pod. Signed data, JSON-LD that needs a remote context, and files that are not RDF are copied unchanged. The result lists the copied text files that still contain the old address;
- offers, unticked, to replace the person’s own old WebID with the new one in their data. Files with signatures, OIDC issuers, keys or group members are never changed by it;
- gives the old WebID no access to the copies (`dropSourceOwner` in `@jeswr/pod-access`). The new account owns everything. With the same WebID on both sides nothing changes;
- lists people with access whose WebIDs are with the same service, and ends with the new WebID and what to do next.

### When the new pod already has something

A fresh pod at solidcommunity.net comes with `public/`, `inbox/`, `settings/`, `profile/` and a README. The plan handles clashes according to what is already there.

- A folder already there keeps its rules. Each new file gets its own rules. If more people can look into the folder, the plan says that they will see the names. Folders that the move locked can finish sharing in one pass, starting with the deepest. The app checks for unexpected children and for changes to who can open them.
- If you leave out a file that was already copied, or keep the version in the new pod, sharing its folder could reveal it. The report names the folders that stayed private. This alone won’t prompt you to continue. Keep the move record and include the item again in a later plan to share those folders. The app checks their contents and rules again first.
- If others could change or add things in a folder such as `inbox/`, the app places the old folder next to it under a name like `inbox-from-old-pod/`.
- A different file usually gets a name like `README-from-old-pod`. The plan shows both dates when available. It suggests replacing the last verified copy only when the recorded versions of both the file and its rules still match. You choose before it writes. Replacing an existing file keeps its rules. A change to either file after review stops the replacement.
- A matching copy needs no upload. If choosing **Keep both** changes where a link should go, the app asks before updating the page that links to it. Keeping the earlier page leaves its links unchanged and the report says so.
- A private copy can finish sharing automatically when the receipt still identifies the copy and its lock. The app preserves changed rules. With uncertain evidence, it asks or leaves the item alone. “Still private” lists only items checked again and found open only to the new owner.
- If the tab closed while a lock was being saved and the app can’t confirm it, the plan suggests **Leave it as it is**. This skips the item and any files inside it for now. **Continue** asks again. Choose **Finish the move here** only if you’re sure the earlier move made the empty item. To leave it out of the move, untick it under **Choose what to move**. Even saving the same rules again can change their version.
- PodSpaces keeps rules at `?ext=acr`. Personal files there can end in `.acl`, `.acr` or `.meta`. Other servers reserve those endings, so `backup.meta` becomes `backup.meta.txt` and a folder gets `-from-old-pod`.

The rules are in `src/engine/planner.ts` and `src/engine/places.ts`, the reasons in [`docs/DESIGN.md`](docs/DESIGN.md).

**Names in public folders.** A public folder may show an empty item before it is
locked, including while the move is stopped. A reader can see the name and an empty
response with a neutral type and a random identifier. Only the locked upload carries
the file’s type and contents. This also applies to files that were empty to start with.

Some pods give no usable version when they create an empty file and drop the mark
that identifies it. If the app cannot tell which empty item it made, it stops at the
first such item. Someone else might have saved an empty file there. The app leaves
it untouched and lists the name to check in your new pod. Choose **Continue** to review
the saved move. Untick any item you don’t recognise under **Choose what to move**.
If this keeps happening, ask your new pod’s service for help.

A damaged, missing, refused or changed file is listed under “Files that were left out” with its
own reason. Other files can still move. If a folder cannot be listed or the sharing cannot be
checked safely, the app stops or asks how to handle it before copying.

If a rule cannot be carried over and dropping it would change who can open or change
the item, a new copy stays private. The report lists it after checking the actual rules.

When a rule names a group, the app checks its list without signing in. It looks up each
list once per plan, even if many files use it. A private list cannot be used to give
access to its members. A lost connection or a busy service pauses the move. If you
choose to share with today's members, the app checks the list again before sharing.

The app reads, validates and copies one file at a time. It checks the old file’s version
and the new file’s rules just before uploading. Before sharing and again at the end,
it checks the old file and compares the copy’s type and SHA-256 digest with what the
current choices produce, including link and WebID updates. This includes files that
matched during planning. The app reads the old file again if its version tag is weak
or missing, or if it cannot confirm the file type from the headers.
If a version tag disappears after review, the app leaves that file alone.

“Verified” applies to the copies checked in that run. If a file changes or a copy cannot
be read back, the report says so. That copy may still be in your new pod. It is left out
of the count while the app checks the other files. The report also lists any sharing
still to finish. Each check covers the version the service returned.

### Limits

**Avoid editing files or sharing in either pod during the move.** The app checks a
folder’s old rules after checking its contents. For a file, it checks the new copy’s
version again just before sharing it. The pod saves the rule in a separate request.
An edit between that last check and the save could still get the earlier sharing.
The two services cannot freeze both pods together. A later check can report a change
but cannot undo access someone already had.

The limit is 65,533 files and folders per pod, counting the top folder and the new pod's
profile check. The selected copies must fit that limit too so a later plan can check them.
If the checks block a start, the message gives the affected path and the reason when known.
A file without a version that the new pod can check can still be left out or kept beside its copy.

The screen counts files as it lists the pods, compares existing copies, checks permissions
and reads each file. For large plans the app checks choices and sharing in small steps.
Each change to a folder's rules rechecks the files and folders below it.
Before writing, the app reads up to four sets of details at a time and repeats the checks
on the current rules. File uploads use Blob bodies, including files above the sign-in library's 16 MiB raw
body limit.

The plan shows the size and lets the person leave out folders or files. A 413 while filling a file leaves it out and still tries smaller files. A second refusal, a 507 or a refusal for a folder or its rules pauses the move for space. Cloudflare can hide a refusal over 100 MB. We check the destination before treating a lost reply for a large upload as a size refusal. When files stayed behind, the result says how many before anything else.

The browser asks to keep the screen awake while it works. It tries a read or conditional
write up to three times, spacing out attempts and respecting `Retry-After`. It checks the
result of an uncertain write before trying again. It removes only an empty item it can
still identify as its own. If it cannot confirm removal, the report lists the address
to check. A lost connection, expired sign-in or service that stays unavailable pauses
the move. A file that alone keeps failing with a server error can be left out.

After the copy, `src/auth/account.ts` adds the old type index entries whose places arrived to the new account’s matching index through `@jeswr/pod-type-index` (on by default) and reads them back. It can also add the old name and photo to a new profile that has none (off by default, as a profile is public). Both are offered only when the old account has something to offer. Neither can fail the move.

While a migration runs, the browser asks before the tab closes or reloads. If either account signs out or changes, the run stops. Cancel during planning discards the plan. Stopping a move waits for the current safe step and reports what arrived.

### Continue after a stop

Use the same browser and sign into the same accounts. Select the same pods and direction. Choose **Continue** to check what arrived and review a new plan. A reload or a new tab never starts writing by itself. Only one tab can write to the new pod at a time.

IndexedDB keeps one small row per item, with addresses, versions, a digest, progress and
your choices. It also keeps the destination, account options and link settings. Files you
left out stay out across a reload or a conflict with another tab. The new review asks
again before a replacement or a change to existing sharing. If your saved choices cannot
be loaded, the move cannot continue. A failure to save pauses the move. These records
contain no tokens, file bodies or permission documents. **Remove move record** clears
the local record without touching either pod. Keep it to recognise copies on a later move.

If you repeat a finished move with the same accounts, pods, destination and options,
the plan starts with the same files and folders left out. Review **Staying behind**
and tick anything you want to include under **Choose what to move**. The app asks
again about replacements and changes to sharing.

Use **Save this report** for the full report. A small summary can also appear in this tab after a reload. It is separate from the receipts that let the move continue.

Screenshot tests run against a development-only mocked engine and mocked accounts:

```sh
pnpm --filter @jeswr/app-pod-migrator test:e2e
```

They cover 375, 768, and 1280 pixel widths in light and dark, capture connection/options/review/run/result screens into ignored `e2e/screens/`, and check overflow, decision gating, abort, and report download. `--mode screens` enables these mocks only in the dev server; builds in that mode are refused. They do not establish live PodSpaces or solidcommunity.net compatibility.

The live journeys build the app and move pods between servers over HTTPS, signing in through each
service’s own login pages, then check from outside the app what arrived and who can open it:

```sh
SUITE_E2E_CHROMIUM=/path/to/chromium pnpm --filter @jeswr/app-pod-migrator test:e2e:live
```

- `e2e/live/leave-podspaces.spec.ts` is the journey this app is for: leaving Inrupt PodSpaces for
  solidcommunity.net, under their real names, by following every suggestion. It also covers a new
  pod that fills up, and names that both pods use. The larger journeys check a 20 MiB video,
  300 files alongside damaged Turtle, a 429, a lost connection and a closed tab. A second tab
  tries to continue during the move. The tests check that an excluded file stays behind
  and that a public folder and a folder shared with one friend regain their sharing.
  One journey leaves out a copied file, reloads the page and includes the file again.
  It checks that the folder regains its sharing without another upload.
- `e2e/live/move.spec.ts` moves a pod between two plain Community Solid Servers.

`podspaces.ts` stands in for PodSpaces: WebIDs outside the pod, one storage origin, and rules that
Inrupt’s own client wrote (`podspaces-acr/`). `solidcommunity.ts` is a Community Solid Server 7
with one pod per subdomain, a small quota and the files a new pod there starts with. The browser
never reaches the real services, so a move between real accounts is still worth trying by hand.
In CI the journeys run every night and when this app or something it depends on changes
(`migrator-live` in `scripts/gate-plan.mjs`). `test:css` runs the engine against real Community
Solid Servers ([`test/css/README.md`](test/css/README.md)); no CI job runs it.

Each shared session provider restores once on mount, including StrictMode replay, and stays
mounted throughout planning, execution and role swaps. Each side's account-bound fetch
(app-session's `accountFetch`, which refuses once that account signed out or was replaced) is passed
explicitly to its private profile reader, server/access probes and migration HTTP adapter.
Global fetch stays pristine; public reads omit cookies. pod-auth alone grants credentials
for verified storage roots; issuer/profile assertions in app code never widen that boundary.
Private profiles retry through the bounded fetch only for the exact signed-in WebID document,
without redirects. Existing complete-graph checks and Unicode/JSON-LD conversion checks remain.
Login cancellation uses abort signals and never signs out either session. Unexpected engine
failures show an interrupted run without inventing counts or claiming verification.

On first mount, the package's `clearLegacyCredentials` removes only the former auth-core stores:
`pod-migrator:{source,target}:sessions` from IndexedDB,
`pod-migrator:{source,target}:remembered-account` and `:recent-accounts` from localStorage,
and `pod-migrator:{source,target}:redirect-flow` and `:redirect-sentinel` from sessionStorage.
The previous `src/auth/connections.ts` configured them; auth-core's controller created the
session stores, remembered/recent account writers and transient redirect records. The app's
theme, migration report, role order and other apps' storage remain intact.

Access documents must belong exclusively to the resource being migrated. Planning inventories
the existing target tree and profile, and execution rechecks advertisements and document scopes
before writing. Shared/inherited ACL URLs produce skip/abort decisions or a safe execution
failure. Final verification also proves the target owner retains root access, including Control,
even when the root was skipped. CSS-effective denials under other ACR nodes are retained
conservatively; ambiguous grants and unplaced constructs produce owner-only/skip/abort decisions.
Verification refuses target documents with foreign scopes, so an ineffective denial cannot hide
an accidentally broader grant.
