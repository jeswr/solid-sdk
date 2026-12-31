<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY GPT-6.3 Astra -->
# Solid Suite

The Next.js application is `@jeswr/app-suite`. Use Node 24 and the root pnpm workspace.

Drive’s Trash is a private folder. Permanently deleting a Trash entry removes everything in its slot.

## Forms and Publish

- In [Forms](src/apps/forms/README.md), add a picture to a question or to the top of a form.
  Shuffle choices or grid columns for each answer. Share offers a link, QR code and email.
  New answers appear in Notifications for forms the account has visited on this device.
  Sending the same answer again counts once. Opening a notice takes you to Answers.
  Open in Sheets copies the current page of answers.
  Choose Data, then Refresh form answers in Sheets to bring later answers into a new tab.
- In Publish, select a site and open Settings to change its theme, accent colour, header
  picture and footer links. Save settings updates an open site. Removing or replacing the
  header takes its old public copy down and keeps the original private. A site made private in
  Permissions stays closed until you choose to make it public again.
- In the editor, use Link or Button to add a web address or choose one of your forms that
  anyone can already answer. More opens Version history. Restoring an earlier version
  saves a private draft. Update is a separate action. Each tab keeps its own unsaved
  writing on the device. Reopen the page to recover a copy. If the page changed in the
  meantime, choose which version to keep. The previous saved draft remains in Version history.
- Deleted pages and sites stay in Trash for at least 30 days. Automatic deletion waits for
  storage to confirm that time has passed. Restore brings back pages as drafts and
  sites closed to readers. If permanent deletion is interrupted, use Finish deleting.
  Publish keeps files it cannot match to the versions recorded on deletion and reports their
  addresses. A new site with the same name takes a fresh address if files remain.
  Edits saved during deletion remain available in Version history after a restore.
  See [the publishing package](../../packages/solid-publish/README.md) for storage, version
  and access rules.

The browser journeys are `e2e/forms.spec.ts` and `e2e/publish.spec.ts`. Set
`SUITE_E2E_SHOTS=1` to keep screen captures in `artifacts/screens/forms-publish/` at the
workspace root. Use `SUITE_E2E_SHOTS=both` with the light projects to capture the same
screens in dark mode too. The live counterparts under `e2e/live/` check access as other people.

## Assistants

Settings > Assistants offers Claude/ChatGPT OAuth setup and connected-assistant management and a read-only personal-data audit view.
Set `NEXT_PUBLIC_SUITE_MCP_URL` to the canonical HTTPS assistant endpoint with path exactly `/mcp`
and no userinfo, query or fragment; unset/invalid runtime values show setup fallback text.
The page reads the owner's monthly `private/pkg/audit/YYYY-MM.ttl` files through
`@jeswr/mcp-connections`, showing at most 100 newest metadata rows from the newest three files.
Personal values and resource URLs are never displayed. Unreadable/malformed or oversized data
shows an error with Retry; a missing audit container is empty. Offline views ask to reconnect,
and account changes discard the previous account's rows. Demo pods include metadata examples.
The page lists at most 100 direct 32-hex connection records with six concurrent bounded reads,
reports unreadable records, and separates active assistants from previously connected ones.
Disconnect requires confirmation, reads a fresh strong ETag, preserves the earliest revocation
and retries once on 412; it is unavailable offline. Failures show a generic retry message.
Connection names also label matching audit rows. Demo pods include list/disconnect fixtures. For a single-user server, revoke access by
rotating `MCP_ACCESS_TOKEN`; such servers write no connection records.
See `src/shell/settings/assistants/SKILL.md` for maintenance and test rules.

Assistant audit categories use the shared MCP labels, including all memory special categories
and Financial. Decision tokens display as plain user text and timestamps use the viewer's
local timezone. The registered-assistant label requires a /clients/ path on the configured
MCP server host; other clients show their host and a path shortened to 32 characters,
without query or fragment. Session-opening failures offer Retry, which reopens the provider.
The audit, Contacts and agent readers share guarded-fetch's bounded strict UTF-8 reader;
malformed UTF-8 fails closed. Their existing byte budgets and size-error messages remain.
Audit/listing and connection reads share one uncached, scoped, redirect-refusing HTTP 200 path,
with 256 KiB and 64 KiB byte caps respectively and the validator for those exact bytes.
Assistant visual snapshots run only for 375-light and 1280-dark; axe runs in all six projects.

## Solid session ownership

The Solid session backend retains the accepted pod-auth Identity, including its public `grantId`,
beside the shell account. Sign-out, expired-session cleanup and rejected identities use conditional
retirement. A newer grant, even for the same WebID, survives stale cleanup; skipped retirement
preserves backend state and blocks reauthentication. Missing ownership metadata produces a warning;
ownership changes produce an informational diagnostic. A remembered account row without an accepted
Identity cannot authorize retirement after reload; restore must establish its grant snapshot first.

## Docs

The [Docs guide](src/apps/docs/README.md) describes live editing, the saved
changes people see on servers without a relay, sharing for comments, page
layout, footnotes and how pictures and new documents survive closing a tab.

## Who can read an app's folder

Mail, Contacts, Notes, Docs, Sheets, Slides, Whiteboard and Chat save through
`appFolderFetch(session, app)` (`src/lib/app-folder.ts`). It creates a missing app folder for the
owner alone before anything goes into it, and checks an existing one without changing it.
`AppFrame` makes that check once the app is idle, so it adds nothing to loading. The answer
stands for five minutes, or until any part of the Suite changes who can read the folder or deletes
it (`src/lib/access-changes.ts`); then the next save checks again.

- Mail and Contacts save nothing while others can read their folder. The notice offers **Make
  private**.
- The other apps support sharing: a notice says who can read the folder and offers **Make
  private** or **Keep sharing**, which this browser remembers. Saving carries on.
- A pod that doesn't say who can read an existing folder never stops a save; the person is told.
  Mail and Contacts save nothing in a folder they have just made until the pod confirms it.
- A check that fails (the pod is unavailable, say) is made again before the next save. Until it
  succeeds, Mail and Contacts save nothing; the others tell the person and carry on.

`src/lib/private-settings.ts` does the same for `settings/` in every account's transport: a new
one is made for the owner alone, and `privateTypeIndex.ttl` and `prefs.ttl` are not written
(the app sees 403) while others can read them. The demo pod skips both. Health, Money and other
apps with only private data use `ownerOnlyContainers` (`src/lib/private-container.ts`).

## Slides

Open **Slides** to start a presentation or import a Markdown or PowerPoint file.
Use **Star presentation** to put a saved presentation in **Starred** on this device until you
sign out. **Trash** opens the bin in Drive, where you can restore deleted presentations.

- Select words in a subtitle, slide text, table, text box or shape. Choose **Text colour**
  or **Highlight colour**. With a keyboard, press Alt+F10 to reach **Text colour**,
  Tab to reach **Highlight colour**, then Enter. Use the arrows, Home or End to pick
  a shade and Enter to apply it. Escape returns to the text. You can also enter six
  hex digits and choose **Use colour**. With no selection the next words use that colour.
  **Automatic** clears the text colour, leaving any highlight in place. **No highlight**
  removes just the highlight. Each change to selected text can be undone separately.
  Highlights choose readable ink unless you set your own. Fixed colours travel with
  the words across themes, Markdown and PowerPoint. Check the contrast after changing
  the background. Titles and speaker notes stay plain text.
- Shift-click objects, or use **Choose several objects** and tap the ones you want.
  With a keyboard, use Tab and Space to add or remove objects from the selection.
  Choose **Group** in **Arrange** or the context menu. Ctrl+G groups and
  Ctrl+Shift+G ungroups (use Cmd on a Mac). Groups have one level. Grouping
  brings the objects together in the stack on the same side of the slide text
  as the frontmost member. Move, resize, align and space a group as one object.
  Double-click a member or press Enter to work inside. Escape returns to the group.
- In **Animate**, choose which objects enter together and whether to show text
  point by point. **Present** steps through the occupied clicks in both directions.
  Markdown keeps the original click numbers. PowerPoint keeps groups with a common
  entrance together. Objects with different entrances stay separate in PowerPoint
  so each can appear on cue. Slides groups them again when you import the file.
- Paste a range of cells to make an editable table. **Insert** (under **File**
  on phones) also offers a movable table and **Chart from Sheets**. Paste or
  choose a chart picture, preview it and describe it for readers. This inserts
  a snapshot. It gives readers no access to the spreadsheet. A standalone table
  with room for its cells stays editable in PowerPoint. When a table has to stay
  inside a shape, PowerPoint shows the columns as tabbed text. Importing the file
  back into Slides restores the cells from that text, including empty cells.
- Drag across a rectangle of cells, then choose **Table** and **Merge cells**.
  By keyboard, move to the end of a cell, hold Shift and use the arrow keys
  to extend the selection. Press Alt+F10 with cells selected, then Enter.
  From a single cell, choose **Merge right** or **Merge down** to join the
  next column or row without dragging. Alt+Shift+T focuses **Table** from
  anywhere in a cell. **Split cell** brings back the grid and leaves all the
  words in the first cell. Undo a merge to put the words back where they were.
  Markdown keeps each join as a comment in its first cell. On import, a join
  can cover only empty cells. PowerPoint tables use native merged cells.
- Close **Comments** and reopen it to carry on writing. Finish or cancel the
  draft before starting another reply. If a conversation disappears or someone
  edits the same comment, you can still copy your words. When device storage
  is available, reopen the presentation and look under **Drafts on this device**
  in **Comments** to recover unsent text. Each tab keeps its own drafts.
  Check what was posted before sending again. Mentions stay in the open tab.

Open windows refresh after a save and on return to a presentation. When the
presentation's storage offers a live relay and connects you, other editors on
the same slide can see your pointer and the objects you select. Their names
are self-reported. Slide text and speaker notes stay out of cursor messages.
The demo and pods without a relay show saved changes only.

Slides combines
independent edits using the last common version. When the same part changes twice,
you can download your version, keep it as a copy or use the saved one. If the
file has disappeared, for example after another tab moved it to Trash, keep a
copy to save your latest changes. This browser keeps
unsent slide edits separately for each window when storage is available. A refusal to
read or save pauses automatic retries for that file. Restore access and choose
**Try again**, or download your work before leaving. If a shared presentation
no longer opens, **Download my earlier changes** recovers the draft from this
device as Markdown. Import that file in Slides to keep working. It contains
picture addresses, so pictures still depend on access to their files.
Readers get new pictures once the presentation containing them has saved.
If this fails, use **Share pictures**
in **Share** after saving.

## Browser tests

`e2e/<app>` drives each app in the demo pod, on a production build with fixtures. A pull request runs
the specs of the apps it touches at 1280 and 375 px; the nightly run covers 375, 768 and 1280 px in
light and dark. So check these before you call a spec done:

- Below 1024 px the sidebar is a drawer: press "Toggle sidebar" first.
- Phones are narrower than 768 px. Tablets get the desktop layout with the drawer.
- Write files to `artifacts/`, never next to the specs.

`e2e/shell-css` runs the shell against a Community Solid Server under `next dev`, nightly only.

## Journeys on a real server

`e2e/live` walks a production build beside a real Community Solid Server, both over HTTPS on this
machine: signing up, making and reopening something in every app that keeps something of yours (not
Home or Insights), asking about it, two people sharing and working together, and what someone who isn't signed in can read. The demo pod grants its owner everything and answers in memory, so it hides sign-in, access and save bugs.

```sh
pnpm run build:live      # a production build whose own provider is the local server
pnpm run test:e2e:live   # starts the servers, runs the journeys, stops them
```

A page fails its test on an uncaught error, or when its owner's own pod answers 401 or 403.
`SUITE_LIVE_REUSE=1` uses a stack already started with `node e2e/live/stack.mjs`;
`SUITE_E2E_CHROMIUM` names another Chromium, and `SUITE_LIVE_BROWSER` is `firefox` or `webkit` for
those browsers. Run them with `--trace off`: a trace would hold the
throwaway accounts' sign-in.

`documents-together.spec.ts` puts two people in one document, spreadsheet, presentation and form at the same
time, takes one of them offline or closes their tab, and takes their access away. The suite can't
subscribe to this server's notifications (it answers 401), so an open item is looked at every 3
seconds.

`SUITE_E2E_PHONE=1` runs the same journeys on a phone's screen (390 by 844) with touch; they
run nightly. Where the phone layout reaches something another way, such
as Share in a menu, the journey takes that way under `PHONE` (`e2e/live/people.ts`).

`accounts.spec.ts` repeats signing in and saving over the ways an account can be set up: several
storages on one WebID, a WebID away from its pod, a profile that does not name its storage, several
identity providers, and type indexes made by another app.

Three variables choose the server. Pull requests run every journey on the default and the account
set-ups with ACP; the nightly gate runs every journey on all five combinations below.

| Variable | Values |
| --- | --- |
| `SUITE_CSS_VERSION` | `7` (default) or `8`, the preview |
| `SUITE_CSS_ACCESS` | WAC by default. `acp` with the server's root passing nothing on, as in its ready-made `file-acp.json`; `acp-open` as `default.json` comes when ACP is switched on in it, where everyone can read every pod and the suite refuses to save |
| `SUITE_CSS_PODS` | `subdomain` gives each pod its own hostname |

Nightly: 7, 7 with ACP, 7 with subdomains, 8, and 8 with ACP, and 7 in Firefox, in WebKit and on a phone's screen. `e2e/live/known-gaps.ts` lists what is
expected to fail where. Such a journey still runs, and fails the run once it passes, so remove its
entry with the fix. Requests for access (`e2e/live/access-requests.spec.ts`) can only be answered where
the owner can read every access rule above their storage. On ACP that means a hostname per pod, so with
pods under one root that journey checks that the owner is pointed to Share instead.
Node Solid Server is not in the list: no suite app can sign in there
(`scripts/sign-in-live/README.md` says why).

Asking for access is on by default. `NEXT_PUBLIC_SUITE_CAPS='{"accessRequests":false}'` turns it off.

### Journeys on a hosted service

`pnpm run test:e2e:hosted` runs the journeys that need no new account against a hosted service and a
deployed suite (the service has to be able to read the suite's client ID document).
`.github/workflows/pod-hosts.yml` runs it weekly, on `main` only, for each service in the repository
variable `POD_HOSTS`, for example `["inrupt"]`. It does nothing until that is set.

Each service needs two accounts used for nothing else: an owner, and a guest that things are shared
with. Keep their details in the GitHub environment `pod-host-<service>`, limited to `main`.
Set that limit before adding the secrets: without it any branch could read them.

| Kind | Names |
| --- | --- |
| Variables | `ISSUER`, `PROVIDER_NAME` (its button on `/signin`), and `NAME`, `WEBID` and `STORAGE` with the prefixes `OWNER_` and `GUEST_` |
| Secrets | `USERNAME`, `PASSWORD`, `CLIENT_ID` and `CLIENT_SECRET` with the same prefixes |

The client ID and secret are the service's own client credentials for the account; they delete what
the run made. A run makes about 60 small documents across the apps, one person at a time, and shares
five things from the owner to the guest. It then deletes each document that the service reported as
created. It leaves the folders, the profile, the type indexes and the suite's settings, and never
deletes anything it did not make. No trace or screenshot is kept.

To rehearse, start `node e2e/live/stack.mjs`, make two accounts on `https://pod.test` and set
`SUITE_HOST_SUITE=https://suite.test`.

## Security headers

The web build sends `WEB_HEADERS` (`next.config.ts`) with every page: no framing, no plugins, no
foreign `<base>`, no type sniffing, and only the Suite's origin as referrer. There is no
Cross-Origin-Opener-Policy, because the sign-in and connector popups report back through
`window.opener`. The native build puts its own policy in each page (`scripts/csp-hashes.mjs`).

After `next build`, `scripts/web-csp.mjs` gives every prerendered page a `script-src` with the
hashes of that page's inline scripts, so nothing else runs there, documents opened from its blob:
URLs included. Pages with an item in their address (`/docs/d/[ref]`) are rendered on first
request, after that step: opened directly they have the headers only, whose `script-src` refuses
scripts from other sites, inline event handlers and JavaScript eval, but not inline scripts. A
nonce would cover those, but it needs middleware, which the native export forbids, and would stop
the pages being cached.

File bytes become blob: URLs only through `@jeswr/suite-ui/blob-url`;
`test/blob-url-lint.test.ts` enforces it.

## Spotify connection

Spotify Connect offers streaming-history ZIP/JSON import without a Spotify Web API app,
or live PKCE with a personal public Client ID. The form shows the callback URI and setup
steps, validates 32 hexadecimal characters, and saves `connect.spotify-client-id` through
suite-sdk pod-backed preferences. A deployment's `NEXT_PUBLIC_CONNECTOR_SPOTIFY_CLIENT_ID`
takes precedence. No client secret is used. Music includes monthly imported Spotify
history; short plays are retained, matching the scrobble import's duration policy.

## Pilot feedback

`/feedback` is available without signing in. It offers a guided interview and a quick note,
with typed answers and optional audio. The interview source of truth is
[the pilot interview](docs/pilot-feedback-interview.md), encoded in `src/feedback/guide.ts`.
The committed eight-stage guide takes precedence over earlier questionnaire drafts.
The root agent layer guard permits the Anthropic SDK only in this app's manifest and
`src/feedback/server.ts`; other app and browser SDK imports remain forbidden.
The server-safe app-name projection in `src/feedback/apps.ts` is checked against every
UI registry app by the guide integrity test because the UI registry is a client module.
SEQ and both UMUX-Lite items use 1 to 7. The optional context of the walkthrough is read
from `suite.walkthrough.v1` (`{ "done": ["drive"] }`); only registry app slugs are accepted.
Participants confirm or correct the read-back before the interview is marked complete.
They can also submit an incomplete record at any point.

Configure these variables on the deployed server. Never prefix secrets with `NEXT_PUBLIC_`.

| Variable | Purpose |
| --- | --- |
| `ANTHROPIC_API_KEY` | Enables the interviewer. Without it the same guide works as a plain form. |
| `FEEDBACK_MODEL` | Interview model, defaults to `claude-opus-5-5`. Uses low effort and structured JSON output. |
| `FEEDBACK_GITHUB_TOKEN` | Fine-grained token restricted to the destination repository, with Contents and Issues write permission and repository metadata read access. |
| `FEEDBACK_RECEIPT_SECRET` | **Required** dedicated secret that signs audio receipts. It is never derived from `FEEDBACK_GITHUB_TOKEN`; without it uploads and submissions answer 503 before any GitHub call. Rotating it invalidates outstanding receipts, and the page then re-uploads recordings still open in the tab. |
| `FEEDBACK_GITHUB_REPO` | Existing **private** repository as `owner/name`. The store checks privacy before writing. |
| `FEEDBACK_ALLOWED_ORIGINS` | Comma-separated exact origins permitted to call feedback routes. Defaults to the request deployment origin, `NEXT_PUBLIC_PUBLIC_SUITE_URL` (or `https://solid-suite.vercel.app`), `VERCEL_PROJECT_PRODUCTION_URL` if set, and HTTP/HTTPS localhost origins. An explicit list replaces these defaults. Include the web deployment and `https://localhost,capacitor://localhost` for native clients. |

The optional `NEXT_PUBLIC_SUITE_VERSION` and `NEXT_PUBLIC_SUITE_COMMIT` identify the client
build in each record. Native clients use the existing `NEXT_PUBLIC_PUBLIC_SUITE_URL` for
these API requests. API route handlers are excluded from native staging and its manifest;
the native artifact checker rejects an exported `api/` directory.

Recordings upload individually to `POST /api/feedback/audio` as soon as they stop, with
one automatic retry (except during a storage cooldown) and a visible saving state. The server
validates the MIME, the magic bytes and the container header (WebM EBML header, first Ogg
page, MP4 box layout; codec data is not decoded), creates a Git blob in the private feedback repo, and returns `{ submissionId, sha, size, ext, sig }`.
The client creates a random submission UUID when the interview starts and sends it as the
`submissionId` query parameter on every audio upload.
The signature contains the expiry as `expiry.hmac`; HMAC-SHA256 authenticates
`submissionId|sha|size|ext|expiry` with a repository-scoped derived key. Receipts expire
after two hours.
`POST /api/feedback/submit` accepts JSON only (at most 1 MB):
`{ submissionId, record, receipts }`, with up to ten authenticated, unexpired receipts.
Receipts from another submission, unknown/forged receipts and duplicate blob SHAs are refused.

Submissions create one atomic Git Data API commit containing all receipt audio blobs,
`submission.json` and `summary.md` under `feedback/<yyyy-mm-dd>/<uuid>/`, then open an issue.
The UUID is the client's submission ID. The same commit reserves it in
`feedback/submissions/<uuid>.json` with a digest of the record and audio and the record directory.
Concurrent writers check this index against each branch head before committing; an ID cannot
save different feedback (409). Identical retries first read `feedback/submissions/<uuid>.issue.json`, committed after the
issue is created and holding its number. If that is absent (for example the POST response was
lost), recovery lists issues with the strongly consistent issues list endpoint (`state=all`,
oldest first, `since` the commit time, at most five pages of 100) and matches the submission
marker, ignoring pull requests and unrelated issues that merely quote it. GitHub search is
eventually consistent and is not used for recovery. If the list cannot be exhausted the request
answers 503 rather than risk a duplicate. If no issue exists the store resumes issue creation
using the original record directory, without another record commit.
Overlapping issue creation within one instance returns 503 until the current request finishes.
The first submit attempt freezes the serialized record and keeps it with its submission ID and
recording receipts in local storage, under `suite.feedback.draft.v2:<owner>` where the owner is
the active suite account (or `signed-out`). A draft expires after 24 hours and is never offered to another account. It is offered only while
the account's session is ready (an expired session locks the page). A shell-level handler removes it
when its account signs out from any page, and a submit still running cannot write it back; a
draft is lost only if the browser closes without sign-out, and then it expires. After a reload the page asks whether
to restore it; the unowned `suite.feedback.draft.v1` key of earlier builds is deleted, never restored.
Retries resend the frozen record verbatim, and answers stay read-only until completion.
Recording audio lives only in the open page. After a reload, receipts that are missing, corrupt or
near expiry cannot be renewed, so the page says the recordings are gone and offers **Submit without
recordings** (a new submission ID) or **Remove recordings and record again**; receipts are stored by
recording number, never compacted. **Start a new submission** asks for confirmation (with a download
option) before discarding anything. The server answers errors with a machine-readable `code`; the page
treats 400, 409, 413 and 415 as permanent, a limiter 429 and a not-configured 503 as never having
reached storage, and only an answer that may have reached storage as uncertain. Completion clears the draft.
The store reads the private repo's default branch once and uses the current head tree as the
base, preserving path segments in branch names such as `team/main`. A non-fast-forward 422
re-reads the head and retries the tree/commit/ref update up to
five times with jittered backoff, without forcing the ref or re-uploading blobs. No issue is
opened until the ref update succeeds. Audio links use immutable commit URLs and require
repository membership. Issue labels are `feedback`, `pathway:guided` or `pathway:quick`, and
`app:<slug>`. Pre-create these labels; a 422 retries without labels. Only the issue number is
returned to the participant. Participant Markdown and HTML are escaped and mentions neutralised;
titles use plain text sanitisation. Full verbatim records remain in the private JSON file.
The issue body stays under 60k characters with a closed transcript disclosure and an external
full-record link. An issue failure may leave a committed record without an issue; participants
can retry to recover its reference or resume creation. Reads have 30-second timeouts; the recovery listing
and issue creation share one 30-second deadline. In-memory coordination cannot guarantee
exactly-once issue creation when two instances finish the same submission at the same moment. Abandoned uploads can leave unreferenced Git
blobs; uploading a recording does not create an issue.

All three POST routes require an allowed Origin, validate and rebuild inputs, and stream-read
within body caps before parsing. The interviewer accepts at most 40 messages of 4000 characters,
text only, which must strictly alternate and end with a user answer. Each model request is
bounded to 24k input characters including collected answers; older exchanges are dropped while
preserving the first message and recent context. Oversized structured answers are rejected.
The model receives a small constraint-free schema of string updates and produces at most
1500 tokens. Server-side coercion and Zod validate ratings, choices and multi-select answers
(delimited by `|`) before merging with collected answers. After 40 user answers the client
continues with the plain guide while preserving its full transcript. Per visitor limits are
30 interviewer requests per ten minutes, 120 per rolling day, 20 audio uploads per hour, and
five submits per hour. IPv6 addresses share a /64 allowance. Each server instance caps 2000
turns, 2000 audio uploads and 200 submissions per UTC day. **All these limits are per instance**;
in-memory counters reset on restart and do not coordinate across instances.
GitHub core responses with fewer than 50 remaining requests or a 403/429 rate limit start a cooldown.
Uploads and new submissions check it before their first write. An admitted submission finishes
its commit and issue creation even if a successful response starts the cooldown; an actual
403/429 still fails without retrying. Uploads and submissions share an instance cooldown
until the primary reset or `Retry-After` deadline (60 seconds when neither is available).
The API returns a friendly 503 with `Retry-After`; the page asks participants to try later
and keeps their answers and audio available through **Download my feedback**.

**Required deployment step: configure an Anthropic workspace spend limit before enabling the
interviewer.** This is the account-level cap across instances. Deploy behind a proxy that
overwrites `x-real-ip` and `x-forwarded-for`. No participant text or audio is logged by these
handlers. Run the optional real-API smoke test with `FEEDBACK_LIVE_TEST=1` and
`ANTHROPIC_API_KEY` set: `npx vitest run --coverage.enabled=false test/feedback-live.test.ts`.
It makes one billable interview turn and is skipped otherwise.

Audio capture always uses MediaRecorder, including when Web Speech dictation is available,
requesting 32000 bits/second where supported. The live transcript fills the answer box for
review. Without dictation the interviewer receives `(voice answer recorded; no transcript)`
and the recording is still attached. Each clip stops at two minutes, up to ten clips of
3 MB each, with magic-byte checks for WebM, Ogg and MP4. Speech recognition may use the browser
vendor's service. Raw audio also stays in memory for the download fallback; leaving the page
loses the local unsent record. Browser and native OS microphone permissions are required.

If storage is missing, submission returns 503. The page always offers **Download my feedback**:
a ZIP containing `submission.json`, `feedback.md`, and all audio files. It also offers this
when a request fails. Native WebViews use the existing platform save sheet for the ZIP.
Vercel Functions have a **4.5 MB request body limit** and can reject oversized requests
before the handler runs, with a non-JSON 413. Each audio request carries just one raw clip
of at most 3 MB; the final JSON submit is capped at 1 MB. Ten clips never share one request.
All turn, audio and submit failures, including non-JSON platform errors, show friendly local
messages and keep the in-memory download available.

## WHOOP connection

WHOOP reads a Data Export ZIP or CSV without configuration, and signs in when its client id
and token proxy are set (see Connect services). See the pod-connectors README for input caps,
metric coverage and unsupported scores. Imports keep the connector container layout;
the Health app's current fixed storage root and metric catalogue are unchanged.

## Connect services

`/connect` takes any export file, recognises it with `detectExport`, and adds it only after
the person confirms. Bank statements go through Money's importer and Pocket links into Bookmarks;
other files go through their pod-connectors adapter. `lib/connect/app-links.ts` names the app
that shows a service's data: list one only if it reads that data, and keep the test that proves it.

A service that needs sign-in is folded under "Not available here yet" until its public client id
is set at build time: `NEXT_PUBLIC_CONNECTOR_<SERVICE>_CLIENT_ID` for `SPOTIFY`, `GITHUB`,
`STRAVA`, `REDDIT`, `DISCORD`, `TWITCH`, `NOTION`, `DROPBOX` and `WHOOP`, and
`NEXT_PUBLIC_CONNECTOR_<SERVICE>_TOKEN_PROXY_URL` for `GITHUB`, `STRAVA`, `DISCORD`, `TWITCH`,
`NOTION` and `WHOOP`. These values are public; client secrets belong in the proxy.
Without a client id GitHub asks for a personal access token instead. It is held in memory for that
import, sent only to `api.github.com`, and never stored. `NEXT_PUBLIC_SHOW_COMING_SOON_CONNECTORS=1`
lists services awaiting approval. Levoit (VeSync) runs from the command line only: see "Connect
your Levoit purifiers" in the pod-connectors README.

Nothing on these pages removes or replaces a person's data without a question that says what
would go. A file that would drop stored items asks first (`replace-question.tsx`). Sample data is
added only on request, needs a tick in a real account, is not offered beside real data, and is
refused when the pod holds any. Its files are recorded with their versions, so one that has been
edited since is removed only after a second question.

A bank statement shows its first rows as they will be saved. For a bank we do not know, dates and
amounts are read by the whole column, and the person is asked when two readings fit
(`lib/connect/statement.ts`). Rows are matched with Money by the bank's own id, else by date,
amount and description, and never with other rows of the same file
(`lib/connect/statement-matching.ts`). A statement already in one account can be added to another.
Every file of a service in a ZIP is added, and files that are left out are named.

## Home cards

Home shows one card per record in a document. A record is a named subject local to the
document that carries `prov:wasGeneratedBy` or `prov:wasAttributedTo` and has a type Home
classifies; the document's primary subject (`#it`, `#this`, else the subject with the most
statements) is added beside them unless it is a provenance activity or agent. A hand-made
document holding several records with no provenance shows only its primary subject's card,
and Home offers no Delete for it, because deleting the document would remove the other
records. Each document shows at most 200 records (the newest), and one refresh at most 1,000,
shared fairly across documents; cards kept from a document that could not be read take their
share like fresh ones.

<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
## Groups and family (sst-581h)

Settings → Groups & family manages shareable `vcard:Group` documents in the owner's
`groups/` container, separately from Contacts' private labels. Names and member WebIDs
are publicly readable so the Solid server can resolve `acl:agentGroup`; only the owner
can change membership. The UI explains this before creation. Group sharing is disabled
on ACP, LWS and unknown access models.

Drive/Docs and the shared Tasks/Sheets dialogs offer groups with member counts, preserve
symbolic group grants when people are edited, and send each member one inbox Announce
attempt per group/resource, with the item's name and the sharer's message, or none when "Notify
people" is unticked. On a pod that can't share with groups the dialog leaves them out and Settings
says so. Removing a group from a multi-resource item (a Tasks project)
removes the data folder first, and the dialog keeps listing a group while any backing resource
still holds it. Permissions displays groups and expandable membership.
Removing a member ends group-derived access when the server next checks membership;
other grants, server caches and downloaded copies are unaffected. Deletion first displays
the owner's pod resources using the group, rescans, and removes those grants. An incomplete
or unsupported scan blocks deletion. Foreign-pod grants cannot be enumerated here.

Family setup marks one group, creates optional Calendar, Photos and Tasks spaces through
the existing application models, grants Viewer or Editor access, and sends one invitation
attempt per member. The Family calendar is always a new, uniquely named calendar
(`calendar/family-<uuid>.ttl`); an existing calendar folder is never adopted and shared.
The Family Photos space is the album. Album membership only references photos, so adding a photo
to an album shared with groups grants those groups Viewer access to the photo's item document,
original and thumbnail (`apps/photos/lib/data/album-groups.ts`). Only photos the owner's own
edit added are extended (never members a group Editor wrote meanwhile), and only the item's own
binaries count (`originals/<id>.<ext>`, `thumbs/<id>.webp`, as upload names them), so an Editor
can't point a shared photo at another one. A reference or binary with any other name is skipped,
never fatal to the rest. A failure is reported and the album edit is kept. Removing a photo from
the album does not revoke that access.
Progress/notification receipts are kept privately in `settings/group-sharing/`. Failed delivery does not undo permissions; claims are recorded
before delivery to prevent duplicate notifications. Multi-resource setup/deletion is not
atomic: partial failures are shown for review and explicit recovery.

If the groups or settings folder holds files written while it was unverified (an earlier build,
or an ACL editor that dropped the seal), Settings → Groups & family says "N group files were
changed outside the suite" and offers Keep or Remove (Remove asks for confirmation); nothing is
deleted until the owner chooses. The demo seeds a fictional Family and Garden team, with the
`groups/` and `settings/group-sharing/` ACLs sealed as group sharing leaves a folder it verified
(see suite-groups: content in an unsealed folder is never trusted). Library behavior and its limitations are
in [suite-groups](../../packages/suite-groups/README.md); `e2e/groups.spec.ts` covers creation,
Drive sharing and Permissions in all configured widths and themes.
