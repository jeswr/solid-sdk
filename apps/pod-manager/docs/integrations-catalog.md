<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->
# Integrations catalog — connect your accounts to your pod

> Status: SPEC. The `/connect` catalog comes from `packages/pod-connectors/src/registry.ts`.
> The catalog is **tier-honest**: every app below is visible in the UI, labelled with
> exactly what works today. We never fake a live connection.

## The common adapter shape

API adapters implement `IntegrationAdapter` in `packages/pod-connectors/src/core/types.ts`.
Export-file parsers implement `FileImportAdapter` in `packages/pod-connectors/src/core/file-import.ts`.

| Member | Contract |
|---|---|
| `metadata` | id, name, tier, `authKind`, OAuth scopes, pod categories it writes, plain-language "what you get" copy, and an honest `requirements` list (what the maintainer must register for live mode). |
| `oauth` | For OAuth adapters, the shared `authorize()` engine in `packages/pod-connectors/src/core/oauth.ts` uses this configuration for **OAuth2 authorization-code + PKCE** in a popup. Access tokens live **in memory only**. Hosts may opt into `@jeswr/pod-connectors/vault` for encrypted refresh credentials (CON-A1). Tokens never enter the pod or `localStorage`. |
| `import(ctx)` | Pull from the source API (`ctx.api` — token-backed when live, fixture-backed in demo), normalise to RDF with **standard vocabularies** (schema.org / FOAF via typed `@rdfjs/wrapper` classes), and write into the pod through `ctx.write(...)` and the host's `PodWriter`. Returns an incremental `cursor` where the API supports one. |

**Idempotency**: imports write whole collection documents at deterministic URLs
(`<podRoot>integrations/<app>/<collection>.ttl`) with deterministic fragment IRIs —
re-import overwrites in place, never duplicates.

## Live-readiness policy (demo vs live)

- A Tier A adapter is **enabled-live** when the host supplies its client id and, where
  required, a token proxy. Pod Manager passes its configured `NEXT_PUBLIC_<APP>_CLIENT_ID`
  values to `createRegistry()` at build time.
- Without a client id the adapter renders in **demo mode**: the full UX runs against the
  adapter's recorded fixtures and writes that demo data into the pod, labelled with a
  visible **"Demo data"** badge. Demo is honest staging, never fake-live.
- Platforms whose token endpoint requires a client secret (no public-client PKCE) also
  need `NEXT_PUBLIC_<APP>_TOKEN_PROXY` — a tiny serverless code-for-token exchanger the
  maintainer deploys. Until both are set, those adapters stay demo.
- **Tier B** OAuth apps require platform partnership/app-review for live connections →
  shown as "Coming soon — needs platform approval". VeSync uses a CLI account login.
- **Tier C** apps have no user-grade API → shown as "Import from export file"; each has
  a shipped parser in `packages/pod-connectors/src/file-adapters.ts`.

Token-proxy env values require HTTPS, with HTTP allowed only on `localhost`, `127.0.0.1`
or `[::1]` for development. Responses must be JSON (GitHub is requested with JSON Accept);
`scope` may be a string or a string array (Twitch), normalized with spaces; other scope
types are ignored. The Node CLI vault key is `CONNECTOR_VAULT_KEY`, never a public Next.js
env value. `--vault` without it exits 2; a key alone warns and leaves credentials in memory.

## Live robustness (sparse-response contract)

The recorded fixtures are tidy; the live APIs are not. Adapters must treat every
nested property on an API response as possibly absent/null, because real
accounts hit shapes the fixtures never exercised (the canonical example: a live
Spotify `/me/playlists` item with no `tracks` object at all, which crashed the
import with *"Cannot read properties of undefined (reading 'total')"*). The
contract for the live-capable Tier-A adapters (spotify, discord, github, strava,
twitch, notion):

- Missing arrays default to `[]`; missing counts to `0`; missing optional fields
  **omit the triple** (the typed vocab setters drop `undefined` — we never write
  the literal string `"undefined"`/`"null"`).
- Null array entries, and items missing the one field they cannot exist without
  (a stable id for their fragment IRI), are **skipped, not fatal** — one bad item
  never aborts the whole import. The skipped count is surfaced honestly on
  `ImportOutcome.skipped` → `ImportReport.skipped`.
- A malformed/absent date is omitted rather than allowed to reach
  `Date.toISOString()` (which throws on `Invalid Date`).
- Each adapter has a `survives a sparse live response …` regression test feeding
  the null-laden shape the live API actually returns and asserting the import
  completes, writes valid Turtle (re-parsed with N3), and leaks no literal
  `undefined`/`null`.

Honest field caveats (advertised "what you get" vs what the live API reliably
gives):

- **GitHub** — repo `description`, `homepage` and `language` are `null` for a
  large fraction of repos; the profile `name` and `bio` are often `null`. These
  render as "not set" (the triple is omitted), not as empty strings.
- **Discord** — the server list depends on the `guilds` scope being granted; if
  it isn't, "your servers" is legitimately empty. `approximate_member_count` is
  only present when the guild listing was requested with counts, so a server's
  member-count line can be absent.
- **Spotify** — playlist track counts come from `tracks.total`, which some
  playlist items omit; those show a count of `0` rather than failing. Items you
  no longer have access to can arrive as `null` and are skipped.
- **Strava** — manual activities carry no `distance`/`moving_time`; those rows
  omit distance/duration rather than showing `NaN`.
- **Notion** — a page with no title property is labelled "Untitled"; a database
  with no title "Untitled database". Pages with no `properties` object at all are
  handled, not crashed.

## Tier A — end-user OAuth (9 adapters)

| App | id | Categories | What you get | PKCE without secret? |
|---|---|---|---|---|
| Spotify | `spotify` | Media | Your top tracks and playlists | Yes |
| GitHub | `github` | Work & education | Your profile and repositories | No — token proxy required |
| Strava | `strava` | Health, Mobility | Workouts, runs and rides | No — token proxy required |
| Reddit | `reddit` | Social & interests | Saved posts and communities | Yes (installed-app flow) |
| Discord | `discord` | Social & interests | Your profile and servers | Yes |
| Twitch | `twitch` | Media | Channels you follow | No — token proxy required |
| Notion | `notion` | Documents | Pages and databases | No — token proxy required |
| Dropbox | `dropbox` | Documents | File and folder metadata | Yes |
| WHOOP | `whoop` | Health | Recovery vitals, sleep, daily energy and workouts | No — token proxy required in the browser |

Go-live checklist per app (the honest list) lives in each adapter's
`metadata.requirements` and is rendered on the app's connect page.

## Tier B — 15 need platform approval, 1 is CLI only

| App | id | Categories | Blocker |
|---|---|---|---|
| Google Calendar | `google-calendar` | Calendar | Google OAuth verification for the sensitive `calendar.readonly` scope |
| Google Contacts | `google-contacts` | Contacts | Google OAuth verification for the sensitive `contacts.readonly` scope |
| Google Drive | `google-drive` | Documents | Google verification and security assessment for the restricted `drive.readonly` scope |
| Google Photos | `google-photos` | Media | Photos Library API approval |
| Gmail | `gmail` | Mail | Google verification and security assessment for the restricted `gmail.readonly` scope |
| YouTube | `youtube` | Media | API audit for watch/like history scopes |
| Google Health | `google-health` | Health | Enable Google Health API in a Google OAuth project; Restricted readonly scopes require Google verification/security review for public use |
| Garmin | `garmin` | Health, Mobility | Partner-program (Health/Connect API) approval. The user's own Garmin Connect export can already be imported (see Tier C). [Partner application draft](./garmin-partner-application.md) |
| Instagram | `instagram` | Media, Social & interests | Meta app review |
| Facebook | `facebook` | Social & interests | Meta app review |
| TikTok | `tiktok` | Media, Social & interests | TikTok developer audit |
| LinkedIn | `linkedin` | Work & education | Marketing/Member-data program approval |
| X (Twitter) | `x-twitter` | Social & interests | Paid API tier + elevated access |
| Slack | `slack` | Work & education | Workspace-admin install approval model |
| Pinterest | `pinterest` | Media, Social & interests | Trial-access review |
| Levoit (VeSync) | `vesync` | Environment | CLI only. Run `pod-connectors import vesync` to import air quality and purifier readings. |

Google Health replaces Fitbit's live API and OAuth, retired on 2 November 2026.
Users must authorize with Google; Fitbit tokens cannot migrate. The deprecated `fitbit`
adapter remains available for stored connections and fixture demos, refuses live imports,
and is excluded from the new-connection catalog. The Google Health writer retains
`integrations/fitbit/` and existing exercise identifiers. There was no Fitbit file importer
in this package. See the [connector README](../../../packages/pod-connectors/README.md#google-health-con-a4)
for imported types, bounded incremental sync and the isolated provider assumptions.

## Tier C — import from export file (15 Tier C apps and 5 hybrids)

| App | id | Categories | Export format |
|---|---|---|---|
| Activity files | `activity-files` | Health, Mobility | GPX, FIT or TCX files, individually or in a ZIP |
| Netflix | `netflix` | Media | Viewing-activity CSV |
| Amazon orders | `amazon-orders` | Finance | Order-history CSV from the export |
| Uber | `uber` | Mobility, Finance | `trips_data.csv` from the export ZIP |
| Apple Health | `apple-health` | Health | `export.xml` from the export ZIP |
| WhatsApp | `whatsapp` | Social & interests | Chat export (TXT) |
| Goodreads | `goodreads` | Documents | Library export CSV |
| Steam | `steam` | Media, Social & interests | Account-data export |
| ChatGPT | `chatgpt` | Documents | Conversations export (JSON) |
| Bank statements | `bank-statements` | Finance | CSV / OFX statements |
| Google Takeout | `google-takeout` | Documents, Media, Calendar, Contacts, Mail, Mobility, Health | Takeout ZIP or legacy `MyActivity.json` |
| Letterboxd | `letterboxd` | Media | Data export ZIP or individual CSV |
| Pocket | `pocket` | Documents | Saved-links CSV from the export ZIP or legacy HTML export |
| The StoryGraph | `storygraph` | Documents | StoryGraph library or Open Library reading-log CSV |
| Telegram | `telegram` | Social & interests | Telegram Desktop chat export (`result.json`) |
| Spotify *(Tier-A hybrid)* | `spotify` | Media | Streaming history ZIP or JSON |
| WHOOP *(Tier-A hybrid)* | `whoop` | Health | Data export ZIP or individual cycles, sleeps or workouts CSV |
| Garmin *(Tier-B hybrid)* | `garmin` | Health, Mobility | Full "Export Your Data" ZIP, `Activities.csv` (load all rows before choosing "Export CSV"), or a single activity GPX/TCX file |
| Strava *(Tier-A hybrid)* | `strava` | Health, Mobility | Bulk export ZIP or its `activities.csv` |
| Reddit *(Tier-A hybrid)* | `reddit` | Social & interests | Data request ZIP or its saved-posts and communities CSV files |

The 20 file importers include five that share an id with an OAuth adapter. Spotify,
WHOOP, Strava and Reddit also appear in Tier A. For Garmin, the connect page offers the file import
alongside the approval-gated Tier B path.

## Vocabulary map (normalisation targets)

| Source data | RDF class | Category |
|---|---|---|
| Spotify track / playlist | `schema:MusicRecording` / `schema:MusicPlaylist` | Media |
| GitHub repo / profile | `schema:SoftwareSourceCode` / `foaf:OnlineAccount` | Work & education |
| Strava run/workout | `schema:ExerciseAction` | Health |
| Strava ride/commute | `schema:TravelAction` | Mobility |
| Garmin run/workout (CSV/GPX/TCX) | `schema:ExerciseAction` | Health |
| Garmin ride/commute (CSV/GPX/TCX) | `schema:TravelAction` | Mobility |
| Reddit saved post / subreddit | `schema:SocialMediaPosting` / `foaf:Group` | Social & interests |
| Discord profile / guild | `foaf:OnlineAccount` / `foaf:Group` | Social & interests |
| Twitch followed channel | `schema:WatchAction` | Media |
| Notion page / database | `schema:TextDigitalDocument` / `schema:Dataset` | Documents |
| Dropbox file/folder metadata | `schema:DigitalDocument` | Documents |
