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

Only informational report items have preselected choices. Items of one kind that offer the same options are one question, answered once or item by item. Its details give the engine’s explanation and the original Turtle rule of each. “Use all suggestions” answers every open question. The last step before the start says how many files the plan leaves behind. The plain wording is in `src/ui/report-words.ts`.

### Leaving the old service

The options ask “Are you leaving this service?”. A pod or WebID under `inrupt.com` preselects “Yes, I’m leaving it”. The app says nothing about any service’s future. That choice:

- turns on link updates (`src/engine/rewrite.ts`). Named nodes and `xsd:anyURI` literals under the old root move to the planned new address, in every RDF type fetch-rdf reads. A file whose links are all relative keeps its exact bytes; a changed Turtle or TriG file keeps its prefixes but loses its comments, which the option says. In JSON-LD only the address strings change: the result must state the same graph as the update asks for, or the file is copied as it was. The old WebID stays as it is unless the next option is on, also when it is inside the old pod. Signed data, JSON-LD that needs a remote context, and files that are not RDF are copied unchanged. The result lists the copied text files that still contain the old address;
- offers, unticked, to replace the person’s own old WebID with the new one in their data. Files with signatures, OIDC issuers, keys or group members are never changed by it;
- gives the old WebID no access to the copies (`dropSourceOwner` in `@jeswr/pod-access`). The new account owns everything. With the same WebID on both sides nothing changes;
- lists people with access whose WebIDs are with the same service, and ends with the new WebID and what to do next.

### When the new pod already has something

A new pod is not empty: solidcommunity.net starts one with `public/`, `inbox/`, `settings/`, `profile/` and a README. No choice opens a file to more people than before. For each clash the plan suggests:

- a folder that is there keeps its own rules and each file gets its own. If more people can look into it, the plan says that they will see the names. A folder left private by a stopped move can finish sharing when the move record matches its lock and no unrelated child would be exposed.
- a folder where others could change or add things, such as `inbox/`: the old one goes to a new `inbox-from-old-pod/` next to it. Nothing is asked.
- a file with other content usually gets a new name like `README-from-old-pod`. The plan shows both dates when the services give them. If the last verified copy and its sharing are unchanged, it suggests replacing that copy. You choose before it writes. A change to either version after review stops the replacement.
- the same file, as after a move that stopped: it is not copied again. With links updated, a copy that leads to `b-from-old-pod.ttl` where the old file leads to `b.ttl` counts as the same, so that running a move again copies nothing twice.
- a private file that used to be shared can finish sharing if the record still matches the app's lock. Otherwise the person may have made it private. One question covers the matching files eligible for sharing and suggests keeping them private. A change to the recorded rules leaves them alone. “Still private” lists only items the app checked again and found open only to the new owner.
- an empty file that a stopped run left gets a choice to finish the copy, including its sharing. If the tab closed before an empty folder got its own rules, check that the folder belongs to this move before choosing **Finish the move here**. In a public folder, only the empty name can be visible before the lock. If a write reply goes missing, the app checks a temporary identifier on the empty file before it fills it.
- a name that ends in `.acl`, `.acr` or `.meta`: PodSpaces keeps rules at `?ext=acr`, so there it is the person’s own file. Other servers keep these endings for themselves, so `backup.meta` becomes `backup.meta.txt`, and a folder gets `-from-old-pod`.

The rules are in `src/engine/planner.ts` and `src/engine/places.ts`, the reasons in [`docs/DESIGN.md`](docs/DESIGN.md).

A damaged, missing, refused or changed file is listed under “Files that were left out” with its
own reason. Other files can still move. If a folder cannot be listed or the sharing cannot be
checked safely, the app stops or asks how to handle it before copying.

If a rule cannot be carried over and dropping it would change who can open or change
the item, a new copy stays private. The report lists it after checking the actual rules.

When a rule names a group, the app checks its list without signing in. It looks up each
list once per plan, even if many files use it. A private list cannot be used to give
access to its members. A lost connection or a busy service pauses the move. If you
choose to share with today's members, the app checks the list again before sharing.

The app reads, validates and copies one file at a time. It hashes the exact bytes to send,
including any chosen link updates. It checks the old file's version and the new file's
permissions again just before the upload. Before opening a shared copy, and again in the
final check, it reads back the file and compares its media type and SHA-256 digest.
Selected files that matched at review get checked too. If the old service provides no
strong version tag the app reads that file again before relying on the match. If a
version tag disappears after review, the app leaves that file alone.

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

The browser asks to keep the screen awake while it works. It tries a read or conditional upload up to three times, waiting a little longer each time and respecting `Retry-After`. Before repeating an upload it checks what arrived and whether it is still safe to write. A lost connection, expired sign-in or long wait pauses the move. **Continue** checks both pods again and makes a fresh plan.

After the copy, `src/auth/account.ts` adds the old type index entries whose places arrived to the new account’s matching index through `@jeswr/pod-type-index` (on by default) and reads them back. It can also add the old name and photo to a new profile that has none (off by default, as a profile is public). Both are offered only when the old account has something to offer. Neither can fail the move.

While a migration runs, the browser asks before the tab closes or reloads. If either account signs out or changes, the run stops. Cancel during planning discards the plan. Stopping a move waits for the current safe step and reports what arrived.

### Continue after a stop

Use the same browser and sign into the same accounts. Select the same pods and direction. Choose **Continue** to check what arrived and review a new plan. A reload or a new tab never starts writing by itself. Only one tab can write to the new pod at a time.

IndexedDB keeps a small receipt for each item, including addresses, versions, a digest and how far it got. It also keeps your destination, link choices and exclusions. No tokens, file contents or permission documents go into these records. The move pauses if the browser can’t save them. **Remove move record** after a finished move clears its receipts without touching either pod. Keep them if you want to recognise earlier copies on another move.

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
  tries to continue during the move. The tests check a public folder and a folder shared with
  one friend before and after resumption.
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
