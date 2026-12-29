<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-80d) -->
<!-- AUTHORED-BY GPT-6.3-Astra (OpenAI Codex) -->

# @jeswr/agent-channels

> Experimental — AI-agent-generated. Private workspace package; sends default to dry-run.

Channel contracts, carriage profiles, capability RDF and origin enforcement for DESIGN §3
(A-005 / sst-31t), plus email MIME and Gmail REST (A-006 / sst-dez), shared metadata carriage
(A-014 / sst-wxu), Microsoft Graph mail (A-024 / sst-1zu), Graph Teams (A-025 / sst-688)
and Discord (A-030 / sst-r57). Slack, Bluesky, Telegram and local Messages have
[fixture-backed adapters](#slack-bluesky-telegram-and-messages) with explicit host seams.
The `ChannelBinding` and `CarriageProfile` declarations follow §3.1.

Every implemented send half exposes `preview(wire): Promise<string>`. It parses the
exact wire without re-rendering, signature verification, credentials or I/O. Parsing
is bounded and fails with `ChannelParseError` on malformed, oversized, truncated or
unsupported input. The executor compares this result byte for byte with the approved
`proposal.renderedPreview` on every attempt, before mandate/approval work or transport;
a difference or parse refusal records `refused(preview-mismatch)` and a
`tamper-suspected` audit outcome, like `wire-mismatch`.

Preview strings preserve visible text and whitespace, with LF line endings. Where the
wire names the provider-side destination (Matrix room, Teams chat, Discord channel,
Mastodon instance, A2A/MCP endpoint), the preview starts with `Where it is sent:\n`, one
`<label>: <identifier>` line per identifier exactly as the wire carries it, and a blank
line, so the owner reads where the message goes before signing (sst-1ihp). Each
identifier must be one visible, non-empty line. Email shows its destination as the `To:`
line, and Direct as the signed message's `to`. Where the
wire also delivers the signed envelope to the recipient's agent (email, Teams, native
Matrix), the preview starts with `Signed message sent to the recipient's agent:\n`, the
canonical JSON of the raw JWS payload on one line, then `\n\nWhat the recipient sees:\n`
and the human text, so the owner approves everything that is sent, not only the summary.
Human text containing any preview heading (including the destination heading) refuses,
so it can't imitate a section; this also applies to footer-only channels.
A prose reply (one attributed text part on a `deliver`, the only content `validateMessage`
accepts) shows its text in full after `Text written by a model on behalf of <party>`: on lines
that start with `| ` in email, Teams, Discord and Matrix, and as one JSON string in Slack. The
256-byte carriages (Mastodon, Bluesky, Telegram, iMessage and SMS) are too short for one and
refuse it.
Structured messages with `authorship` show `Contains text written by a model on behalf
of <party>` in their human text too. Unmarked messages keep their existing text.

The send halves for Bluesky, iMessage, Mastodon, SMS, Telegram, Discord, Teams and Slack
expose the pure `carriesProse(text)` check. A false result means the prose cannot fit,
even without the variable parts of the summary. It counts the text as the binding
writes it, plus fixed attribution, prefix and footer text. Discord and Teams also
check their refused control and format characters. With a draft-to-prose mapping,
the executor's projector refuses these drafts as `bounds-exceeded` before signing.
It refuses ill-formed Unicode text or a throwing check as `malformed` before signing.
A true result is not a promise that render will succeed. The party, identifiers,
summary and signed envelope can still make the full message too long after signing.
Any preview longer than the proposal record's 16384-character `renderedPreview` limit
refuses. Character classes come from the runtime's Unicode tables, so run the proposer and
the executor on the same Node version: otherwise a newly assigned emoji can preview on one
side and refuse on the other, which the executor records as preview-mismatch.
Proposals queued before a preview format change (including the destination section)
fail the executor's preview check (preview-mismatch, or wire-mismatch for Discord, whose
wire gained the channel) before any mandate, approval, credential or provider work, and
are never sent under the old digest. Drain or re-propose them under a new proposal ID
when deploying; the owner approves the new digest.

| Send family | Preview |
| --- | --- |
| MIME renderer, Gmail, Graph mail (including Workspace) | `To: <To header>\nSubject: <Subject header>\n\n<decoded text/plain>` (footer included, only decoded CRLF becomes LF), after the signed message. The HTML alternative must equal the renderer's HTML for that text and carrier; any header beyond the renderer's own (Cc, Bcc, Reply-To…) refuses |
| Matrix | `Matrix room: <roomId>` and `Matrix transaction ID: <txnId>`, then the signed message from the native envelope, then exact `content.body`. Content must be exactly `msgtype: m.text`, `body` and the envelope: edits, relations and formatted bodies refuse |
| Signal/WhatsApp bridges | The room and transaction ID as for Matrix, then exact `content.body` (bridges send no envelope; the body already includes every body value) |
| Graph Teams | `Microsoft Teams account: <account>` and `Microsoft Teams chat: <chat>`, then the signed message from the card data, then the card's single `TextBlock.text`. The HTML chat body must equal that text, escaped, plus the attachment marker; extra card, request or attachment fields refuse |
| Mastodon | `Mastodon instance: <origin>` and `Mastodon account: <sender>`, then exact `request.status` (which starts with the pinned recipient mention); the request must be exactly a `direct` status (no spoiler, poll or media) |
| Discord | `Discord channel: <snowflake>`, then exact `content`, LF, then the embed `footer.text`; no components, polls or mention changes. The wire is `{ channel, request }` and only `request` is posted |
| Slack | Account, workspace, sender, channel and client message ID, then the signed message, visible summary and context footer |
| Bluesky | Account, PDS and conversation, then the message including the linked footer |
| Telegram | Account and owner chat, then the exact text including the linked footer |
| iMessage/SMS | Account, service and recipient handle hash, then the exact footer-bearing text |
| Direct | The signed message as canonical JSON, decoded from the JWS payload: native carriage has no human text, so the owner approves the message itself |
| A2A, MCP | `A2A endpoint the operator pinned: <endpoint>` (or `MCP`), then the signed message: the owner approves where it goes and exactly what the peer receives |

All preview text refuses characters that render as nothing: controls, bidi and other
format characters, default-ignorable code points (other variation selectors, Hangul
fillers), U+2800, line/paragraph separators, private use, unassigned code points and
noncharacters. Some legitimate text therefore refuses (ZWNJ/ZWJ in Persian or Indic
conjuncts, subdivision flags, CJK ideographic variation selectors), and in envelope
carriages that applies to the whole signed message. Emoji sequences survive: a
variation selector directly after a pictograph or keycap base, and a zero-width joiner
only between pictographs. Markdown is not interpreted: Discord and Teams may render
markup in the text differently from the plain preview.

The root exports the shared legacy `BridgeMessage`, email projection helpers,
`ChannelAdapter`, explicit-parser `InMemoryChannelAdapter`, `TokenProvider`, profile
constants, `toRdf` and `capabilityToTurtle`. RDF delegates to agent-model's validated
Solid Resource / RDFJS wrapper mapping and rdf-serialize. Legacy-bridge re-exports
these shapes, preserving its email-default adapter and parser.

`createOriginScopedFetch(ORIGINS, options)` snapshots the binding's origins before any
request. It checks each target before DNS/connection, uses guarded-fetch with DNS
pinning by default, and refuses redirects. `options.createTransport` is a trusted
factory for a DNS-pinning transport or test fake. It receives frozen construction
options including `maxRedirects: 0`, which it must apply internally: passing a
preconstructed redirect-following fetch is unsafe because an outer refusal runs
after that fetch has already followed the redirect. `allowLoopback` is exclusively
for local tests. Send calls pass `beforeDispatch` in the request init. The scoped
fetch gives that hook to a separate transport for the request; trusted factories
must run it synchronously after their own DNS/destination preflight and immediately
before the underlying fetch, with no intervening await. The default Node transport
honors it after its inner DNS guard, including after outer body buffering. Read-only
ingest calls omit the hook. Hooks and refusal identity remain isolated per request.

`./direct` exports only `createDirectReader`. `./direct/send` owns the send half;
only agent-executor and channel tests may import it. `./testing` exports
`createInMemoryDirectBinding` and `RecordingTokenProvider` for tests. Layer lint
permits that single internal test-factory composition edge and refuses production
imports of `./testing`.

`./provider/send` exports `ProviderRejectedError` and `SendNotDispatchedError` without
loading reader or provider implementations. The latter proves no effectful send request
was dispatched and retains the original local validation/expiry/credential/preflight
error as its cause. Matrix room-state reads do not count as send dispatch. Failures
parsing provider responses after send dispatch keep their original uncertain outcome.
Executor adapters may use this send-only surface to distinguish definitive pre-delivery refusals from uncertain errors. Preserve the
class identity when adapting sends; a name or message string is not sufficient evidence.

The test factory takes `{ tokens, verify, now? }`. `verify` must be a pure local
signature verifier returning the protected Message after checking the pinned key
and intended audience. Missing/unverifiable messages fail closed. Rendering is
deterministic; validation and transmission enforce freshness. Lookup may reconcile
an accepted message after expiry, using exact bytes as positive evidence.
Parsed BridgeMessages carry unverified JSON-LD; parsing confers no authority.
The daemon host's inbound gate uses the root's pure `readEnvelope(raw)` validator and verifies the recovered JWS.
It applies the same 64 KiB byte and compact-JWS string bounds as the direct parser.

`transmit(wire, { account, tokens, assertAuthority, dryRun? })` defaults to dry-run. Explicit
`dryRun: false` delivers only to the isolated in-memory inbox selected by `account`;
there is no network transport. Read paths request only `tokens.read(account)`;
send paths request only `tokens.send(account)`. Grants carry distinct `access`
discriminants and nonempty tokens. The recording provider uses distinct fake grants.
The executor supplies a required synchronous `assertAuthority()` fence. Every send
binding calls it after all credential, signature, approval and preflight awaits,
through the request-local `beforeDispatch` hook after all DNS/destination checks,
immediately before each underlying fetch (including Matrix room-state reads), or
before accepting a direct message. Freshness is rechecked at that boundary too.
No await separates the fence from dispatch.
It checks the executor revision and authority deadlines; a grant alone never
authorizes a later transmission. Invalidation fails definitively before delivery.
Pagination is account-scoped, bounded by total bytes and item count, and fails when
the next item cannot fit. Exact repeated sends are idempotent; conflicting bytes
or destination accounts are refused. Lookup has `finalAbsence: true`.

All DESIGN §3.2 rows have frozen constants in `CARRIAGE_PROFILES`. Only email's
25,000,000-byte limit is specified there. Other structured profiles use the pilot's
64 KiB local ceiling; Discord uses an 8 KiB local JSON request ceiling with separate
2000-character content and 2048-character footer limits; Signal/WhatsApp use the
64 KiB local ceiling over Matrix. Other footer-only profiles
conservatively cap visible text at 256 bytes. LinkedIn/X have zero-byte read-only profiles. No profile
constant implements sending. The direct descriptor advertises zero owner rate
limits by default; it is a capability statement, never permission to send.

Gmail, Microsoft Graph mail, Graph Teams, GitHub notifications, Mastodon, Discord, Matrix and the
optional read-only X binding are implemented; see their sections below.

| Binding | Ingest | Send | Carriage |
| --- | --- | --- | --- |
| `graph-teams` | Per-chat messages and joined-team channel messages, incremental from per-conversation watermarks (first-run baseline of the newest page) | Existing pinned chats | `teams-card/0.1` |
| A2A (`./a2a/send`) | None (the daemon's cloud listener receives A2A) | Operator-pinned peer endpoints | `a2a-data-part/1.0` |
| MCP (`./mcp/send`) | None | One operator-pinned remote tool server per binding | `mcp-tool/2026-07-28` |

Gmail notification triage labels recognised LinkedIn notification senders as
`linkedin-proxy`, retaining the email provenance and an explicit unverified warning.
`./x` exports the opt-in `createXReader` and a shared `createXSpendCounter`; the
counter refuses calls beyond a configured cap within each UTC accounting period.
There is no LinkedIn or X send binding. See [LinkedIn and X limits](../../docs/bindings/linkedin-x.md)
for the mailbox rule, OAuth 2 PKCE read scopes, configured cost bounds and
process-local counter lifetime.

`./github` exports `createGithubReader({ account, now? })` (A-033 / sst-cq2).
It ingests notification metadata with `gh api /notifications` and
`/notifications/threads/{id}`. Install `gh` and authenticate it separately with
`gh auth`; the binding never obtains tokens or calls `TokenProvider`. The daemon
must associate the opaque `account.id` with that process's active GitHub account,
keep the auth context fixed during pulls, and use a separate context for each
account. Requests explicitly select `github.com` and GET, use `execFile` with an
argument array and `shell: false`, and cap output at 1 MiB with a 30-second deadline.
Provider URLs are never followed. Child-process errors discard stdout/stderr.

```ts
import { createGithubReader } from '@jeswr/agent-channels/github';

const account = { id: 'github-personal' };
const reader = createGithubReader({ account });
const page = await reader.ingest.list(account, savedCursor, {
  maxItems: 20,
  maxBytes: 256 * 1024,
});
for (const item of page.items) {
  const message = reader.ingest.parse(item);
  // Persist the message before advancing the saved cursor to page.next.
}
```

One list call reads at most one 50-item provider page and fetches thread details
until either caller bound is reached. Cursors bind to the configured account,
retain pending thread IDs from the fetched page and the polling window. Completed
windows overlap one second; consumers must deduplicate stable message IDs. A
nonempty result may have another page, and an empty result may complete a window.
Continue from `page.next` on subsequent scheduled pulls. Pending IDs are drained
without re-fetching the list.
Concurrent updates can shift records between provider pages, so multi-page windows
are replayed until two complete ID scans agree before advancing the completed
watermark. Scans use bounded fingerprints rather than retaining the entire window;
continued provider changes can require additional pulls and replays. Legacy offset
cursors conservatively replay their window from page one. No read/done mutations
are made (`all=true` includes already-read notifications).

Parsing uses the exact thread response bytes for provenance, enforces the shared
64 KiB/depth/node/string caps, strips controls from metadata, and ignores `native`.
The subject title becomes plain text; repository, reason and subject type become
low-trust signals. Thread metadata identifies no sender and provides no issue or
comment body. Updates have distinct message IDs (`github:<id>:<updated_at>`) and
share a conversation key (`github:<id>`). Malformed items raise `ChannelParseError`.
The frozen `GITHUB_READ_ONLY` profile and descriptor advertise zero send bytes,
`sendSupported: false`, and no structured payload. There is no `./github/send`.
See the [GitHub notification API](https://docs.github.com/en/rest/activity/notifications)
and [`gh api` manual](https://cli.github.com/manual/gh_api) for provider behavior.

Provider exports without a section above remain reserved for their own tasks. Packages
remain private per ADR-001 D5.

Run `pnpm run lint`, `pnpm run build`, `pnpm run typecheck`, and `pnpm run test` here.

Tests enforce 100% coverage per source file in every metric, with real local
Ed25519 signatures, adversarial inputs, a loopback HTTP server and a Turtle golden.

`./email-mime` implements the pilot's bounded MIME inspection and provider-copy
verification. The caller injects legacy-bridge's `parseEmail` function; this keeps
its hardened parser and avoids reversing legacy-bridge's dependency on channels.
`inspectEmail(raw, { parseEmail, recipient, ownAccounts, footer? })` returns the
BridgeMessage, unverified structured proposal and parity result. The trusted
receiving account selects STRICT parity when it is in `ownAccounts`, otherwise
LENIENT parity. An unauthenticated `To` header cannot select a weaker mode.
Plain human email remains an observation. Conflicting carriers always fail closed;
parsing and parity never confer verified identity or authority.
Before returning a proposal, inspection checks every JSON-LD part and HTML script
carrier in the bounded MIME tree, including copies omitted by the legacy parser's
caps. Incomplete extraction or unparseable JSON-LD refuses the proposal in both modes.

`./email-mime/send` exports `createEmailRenderer({ from, recipients, footer?,
verify, now? })`. `recipients` pins actor identifiers to single mailboxes; no
inbound Reply-To or model-selected address is used. The pure local `verify`
callback verifies the compact JWS, sender key and intended audience. Rendering
preserves the pilot's deterministic synthetic-test summary and appends the
configured single-line footer (default `AGENT_FOOTER`, DESIGN §3.2's J2 wording).
Send, inspect, Gmail ingest and provider-copy lookup all use that same default;
a deployment overriding it must supply the same footer for STRICT parity. MIME has plain text,
HTML with an inline JSON-LD carrier, a matching `application/ld+json` attachment,
and `X-Agentic-Reply: 1`. Its date and boundaries are derived from protected
content, so rendering and validation re-derive identical bytes. Validation checks
the entire MIME and digest, refusing extra recipients, changed headers or content.
The pilot's 512 KiB local MIME ceiling remains stricter than email's advertised
25,000,000-byte provider profile. MIME itself has no transmit method.


`./gmail` exports `ORIGINS` and `createGmailReader({ tokens, parseEmail, recipient,
ownAccounts, footer?, transport? })`. Reads use only `TokenProvider.read`. The
binding fixes the API user to `me`, snapshots the allowed origins
(`https://gmail.googleapis.com`, `https://www.googleapis.com`), and refuses
redirects through `createOriginScopedFetch`. `transport` uses the same trusted
transport-construction seam as that guard; tests inject recorded fixture responses.

`ingest.list` captures `users.getProfile.historyId` before an initial full
`users.messages.list`, then retrieves `users.messages.get?format=raw`. Later polls
use `users.history.list` with `startHistoryId` and `historyTypes=messageAdded`.
Only a history 404 triggers a new full listing. The opaque account-scoped cursor
retains page tokens, pending IDs and the baseline until every page is drained;
item and aggregate raw-byte bounds never drop pending messages. Duplicate IDs
within a page are fetched once, deleted-message 404s are skipped, and other
failures leave the caller's previous cursor usable. A page holds at most 512
pending IDs. A successful message response over the transport cap or a valid raw message
over the local MIME ceiling produces one body-free `bounds-exceeded` refusal, counted
against the item budget and identified by the digest of the binding, account and
message ID. A message over only the caller's poll budget stays pending until it fits.

`./gmail/send` exports `createGmailSend`, combining the MIME render options with
`{ account, tokens, parseEmail, verifyApproval, transport? }`. The executor must
supply `verifyApproval(wire, account)`, which verifies a current owner approval
bound to that exact digest and sender account. Capability descriptions and
recipient pins grant no authority. A real transmit requires `dryRun: false`,
verified signed content, an exact re-render, current validity, the configured
account, a separate `TokenProvider.send` grant, and successful owner approval.
Validity is rechecked after credentials, approval and transport preflight awaits;
the executor authority fence then runs synchronously immediately before dispatch. Dry-run requests no
credentials and makes no network call.

Transmit uses `users.messages.send` with the reviewed MIME as canonical base64url.
HTTP 400 is a definitive `ProviderRejectedError`; explicit OAuth refusals described
below also fail definitively. Other failures or a malformed acknowledgement remain
uncertain once a send request has been issued. All local refusals before send
dispatch are definitive non-delivery, including expiry during approval or DNS.
This binding performs no send retries. Lookup
preserves the pilot Message-ID derivation and uses read credentials to search
`rfc822msgid:` across all labels and inspects at
most ten raw candidates with `verifyProviderCopy`. Added provider headers are
allowed; changed original headers, recipients, signed content or human copies
are refused. Lookup works after message expiry and returns only `found` or
`unknown`. Gmail never sets `finalAbsence`.

The root exports pure DESIGN §3.2 envelope codecs. `encodeEnvelope(compactJws)`
produces canonical JSON-LD with the inline context `{ agent: AGENT }`, type
`agent:SignedMessage`, `agent:wireFormat: "jws-compact"`, and `agent:compactJws`.
`decodeEnvelope(textOrBytes)` returns `{ text, compactJws }` after bounded UTF-8/JSON
parsing and exact context/field checks. `encodeEnvelopeObject` and
`decodeEnvelopeObject` provide the same contract for parsed objects, including
Teams Adaptive Card `data`. Decoders reject remote contexts, extra fields and
object accessors. They never fetch, verify signatures or grant authority.

`encodeMetadataField` / `decodeMetadataField` wrap that envelope as Slack
`{ event_type: ENVELOPE_KEY, event_payload: envelope }`. `encodeEventContent` /
`decodeEventContent` use Matrix's `content[ENVELOPE_KEY]`, preserving unrelated
`body`/`msgtype` fields on decode. `ENVELOPE_KEY` is `org.jeswr.agent.envelope`.
These utilities cap the envelope at 64 KiB; provider bindings must also bound the
complete message and add the required human footer. They implement no sends.

The email contract keeps all three copies on every outbound MIME: deterministic
plain text with the configured footer, HTML with that same text and an inline
JSON-LD script, and an identical JSON-LD MIME attachment. `X-Agentic-Reply: 1`
advertises carriage support; `List-Unsubscribe` is absent. The signed propose
golden fixture in `test/fixtures/propose.eml` passes STRICT parity on its own output.
Legacy-bridge's `detectBridgeCapability` consumes the parsed headers, JSON-LD
blocks and text body to report unverified discovery hints; see its PROTOCOL.md.

`./graph-mail` exports `ORIGINS` and `createGraphMailReader` with the same
`{ tokens, parseEmail, recipient, ownAccounts, footer?, transport? }` options as Gmail.
It resolves `/v1.0/me/mailFolders/inbox?$select=id` once per account and reader,
then reads `/v1.0/me/mailFolders/inbox/messages/delta?$select=id`, follows validated
`@odata.nextLink` / `@odata.deltaLink` URLs, and retrieves each message's MIME via
`/v1.0/me/messages/{id}/$value`. The same injected email parser enforces parity.
Requests use immutable Graph IDs. Cursors bind the account and preserve pending
IDs until the item/byte limits are drained. Duplicate IDs within a page and deleted
tombstones are skipped. A listed message whose MIME fetch answers 410, or 404 with the
code `ErrorItemNotFound`, no longer exists: it returns a `malformed` refusal, whose digest
is derived from the binding, account and ID, and paging continues. Any other non-2xx MIME fetch preserves the cursor for
retry, including a 404 that concerns the whole mailbox.
A successful fetch of oversized MIME returns a `bounds-exceeded` refusal and
paging continues. The refusal carries the message ID and a digest of the MIME
bytes, or a digest derived from the binding,
account and ID when the transport withholds the bytes. HTTP 410 or a 4xx response
with error code `syncStateNotFound` on a saved delta state restarts the initial
inbox sync. Other errors preserve the previous cursor for retry. Pages cap at 512
rows and cursors at 64 KiB.

Continuation URLs accept slash and parenthesized folder keys, including lowercase
`mailfolders`, for the inbox alias or the independently resolved inbox ID. They must stay on the inbox delta operation at
`https://graph.microsoft.com`; credentials in URLs, fragments, duplicate query
parameters, other operations and repeated next-page links are refused. The
declared origins are `https://graph.microsoft.com` and
`https://login.microsoftonline.com`. Origin sets cannot widen token destinations;
redirects remain refused. OAuth is owned by agent-credentials. Composition adapts
`StoreTokenProvider('microsoft', { store, transport, resource: 'mail' })`'s token
strings to the channel's `{ access, accessToken }` grants, using its separate
`read(account.id)` / `send(account.id)` methods (`Mail.Read` / `Mail.Send`). The
channel never opens a credential store or acquires consent itself.

`./graph-mail/send` exports `createGraphMailSend`, with the same options and owner
approval contract as `createGmailSend`. It renders and validates the canonical
§3.2 MIME, then projects those exact checked bodies, pinned mailboxes, subject and
deterministic `internetMessageId` into Graph message JSON. `/me/sendMail` receives
the HTML body with its inline JSON-LD, a matching `#microsoft.graph.fileAttachment`
containing base64 JSON-LD, `internetMessageHeaders` containing `X-Agentic-Reply: 1`,
and `saveToSentItems: true`. Graph's JSON API accepts one HTML body; Exchange
generates the plain-text alternative. No weaker receiver parity mode is selected
to accommodate provider rewriting.

Real sends require `dryRun: false`, the configured account, verified current signed
content, a send grant and approval bound to the reviewed MIME digest. Expiry is
rechecked after token acquisition and approval. HTTP 202 is acceptance only and
returns the deterministic Internet Message-ID as `providerRef` because Graph
returns no object ID. HTTP 400 is a definitive rejection; other statuses and
transport failures remain uncertain. The binding never retries sending.

Lookup uses a read grant and an `internetMessageId eq '…'` filter on `/me/messages`,
then verifies at most ten candidate MIME copies. Exchange-generated dates,
boundaries and transfer encodings may differ. Sender and recipient headers must
each contain exactly one pinned mailbox; bare addresses and quoted or unquoted
display names with angle brackets are accepted. Subject, Message-ID and carriage
header must still match exactly; duplicate headers and extra routing/reply
destinations are refused. Exchange's `Content-Description` metadata is allowed on
the JSON-LD attachment. STRICT parity checks every human and structured MIME
copy and requires the original signed carrier. Lookup works after expiry and
returns `found` only with positive evidence. Misses, rewritten human content or
stripped carriers return `unknown`; mail never advertises `finalAbsence`.

Graph tests use synthetic recorded response shapes and injected transports,
including 202 responses with empty bodies. No live provider or credentials are used.
Provider contracts: [delta](https://learn.microsoft.com/en-us/graph/api/message-delta?view=graph-rest-1.0),
[sendMail](https://learn.microsoft.com/en-us/graph/api/user-sendmail?view=graph-rest-1.0).

`./graph-teams` exports `createGraphTeamsReader({ tokens, transport?, sleep?, now? })`
and Graph-only `ORIGINS` (A-025 / sst-688). It traverses `/me/chats` →
`/me/chats/{id}/messages` and `/me/joinedTeams` → `/teams/{id}/channels` →
`/teams/{id}/channels/{id}/messages` using read grants. Provision delegated
`Chat.Read`, `Team.ReadBasic.All`, `Channel.ReadBasic.All` and
`ChannelMessage.Read.All`; channel access can require tenant administrator consent.
Send grants use `ChatMessage.Send`. OAuth and tenant consent stay with the host.

Account-scoped cursors retain queued collections, pending messages and a
per-conversation watermark (the newest `lastModifiedDateTime` seen, as a millisecond
UTC ISO instant) across restarts. Every chat or channel still gets one request per
poll, but polls are incremental:

- Chats are read newest-first with `$top=50`, `$orderby=lastModifiedDateTime desc` and,
  once a watermark exists, `$filter=lastModifiedDateTime gt <watermark>`; paging stops at
  the first row at or below the watermark.
- Channel messages support neither. Graph documents channel roots as "sorted by the last
  modified date of the entire reply chain", so channels are read with `$top=20&$expand=replies`
  and each root's sort key is the newest `lastModifiedDateTime` of the root and its expanded
  replies. Paging stops only at a root whose key is at or below the watermark. A root whose
  key is not fully visible (no `replies` array, a `replies@odata.nextLink`, or an untimed
  reply) is no evidence of being caught up, so paging continues, up to the page bound.
  Replies only make up the sort key: they are stripped from the delivered root and are not
  delivered. The channel watermark is the newest chain key read. This design assumes the
  documented sort key is the maximum `lastModifiedDateTime` over the chain; Graph's channel
  `messages/delta` is not used because its v1.0 reference no longer documents it.
- In both, a root or chat row is delivered only when its own `lastModifiedDateTime` is above
  the watermark, whatever the server returns. A watermark never passes the reader's
  `now()`: a row stamped in the future is delivered again on each poll until then.
- A conversation with no watermark (first run, or evicted, below) is read as one page
  only: the newest 50 rows (20 for a channel) are delivered and become the baseline. A page
  that is too large is read in smaller parts until they have that many rows. Older history is
  not read, matching the descriptor's `historyWindow: "PT0S"`.
- A watermark is committed only after the conversation's remaining continuation jobs and
  pending items have drained in a returned cursor, so a crash before the host saves the
  cursor replays rather than skips. Watermarks never move backwards.
- At most 512 watermarks are kept. Beyond that the least recently modified conversation
  is evicted and re-baselined from one page on its next read. The evicted conversations
  are the oldest, so they are evicted again on every scan and their newest page is
  delivered again on every scan (consumers deduplicate stable IDs). Accounts with more than 512 active
  conversations therefore lose the "never skip" property for the evicted ones when more
  than 50 messages arrive between polls.
- One conversation reads at most 64 message pages (3,200 rows) per scan. If more remain
  above the watermark, reading stops and the cursor carries one explicit
  `bounds-exceeded` refusal with ID `<conversation>:gap:<watermark>` and a digest of the
  conversation, watermark and skipped continuation; the watermark then advances to the
  newest row read. Gaps are never skipped silently.
- A message page over the 1 MiB response cap, or one that does not parse within the page
  bounds, is retried with half its `$top` (added to a continuation that has none), down
  to one row, and then, for a channel page that names `$expand=replies`, once without
  the expansion. A page still too large is refused as the same explicit gap (ID
  `<conversation>:gap:<watermark>`, or `:gap:baseline` with no watermark), so one
  conversation never stalls the account. When one row fits the saved cursor but its
  continuation does not, the row is delivered and the gap covers the rest. A listing page
  over the cap refuses the call.
- An HTTP 403 on a channel message page (first or continuation) marks channels
  unavailable and discards that conversation's progress for the scan, so its watermark
  stays where it was and the unread pages are read again on the next scan.

Each call reads at most 32 collection pages and then yields its cursor, so an account of
any size completes over several calls. Listing pages (`/me/chats`, `/me/joinedTeams`,
`/teams/{id}/channels`) count toward a scan bound of 512; reaching it means a listing
cycle that makes no progress, and the call refuses with `Teams scan exceeds page bound`.
At most 512 queued collections or pending items are kept; message pages carry at most
256 rows. Pages and cursors cap at
1 MiB; individual messages, cards and complete local send wires cap at 64 KiB,
with the shared depth/node/array limits. The cursor retains oversized messages as
`bounds-exceeded` refusals with the ID and digest. Pending refusals count toward the
caller item bound. A valid-sized message that cannot fit the caller byte bound
alone refuses the call. Completed scans restart on the next poll with the committed
watermarks. Cursors saved before watermarks existed are accepted and resume with no
watermark. Edited messages reappear with their stable ID when their
`lastModifiedDateTime` passes the watermark. This poller does not use Graph delta
queries, fetch channel reply collections or deliver channel replies.

Continuation links must retain the current collection path on
`https://graph.microsoft.com/v1.0`. The one exception is Graph's documented chat form:
a continuation of `/me/chats/{id}/messages` may be on `/chats/{id}/messages` for the
same chat ID (and back), and is read as the same conversation. A baseline's unfollowed
continuation is not validated. Otherwise credentials, fragments, unrelated query keys,
duplicate query keys and immediate repeated links refuse. Query keys are limited to
`$top`, `$skip`, `$skiptoken`, `$orderby`, `$filter` and `$expand`. `$orderby` and
`$filter` are accepted only on chat message collections and only as exactly
`lastModifiedDateTime desc` and `lastModifiedDateTime gt <millisecond UTC instant>`;
`$expand` only on channel message collections and only as `replies`; in saved cursors and
provider links alike. A continuation may drop them but never change them. Message pages
parse with node and array bounds sized to the 1 MiB byte bound. The per-conversation page
bound stops longer pagination cycles. Redirects are refused and tokens go only to Graph.
Read HTTP 429/503 responses with a valid `Retry-After` use at most three retries
and 30 seconds of cumulative delay and elapsed time per collection request.
Both seconds and HTTP dates are accepted; excessive or invalid delays stop retries.
`sleep(milliseconds)` and `now()` are trusted injectable timing seams for tests.

HTML bodies (case-insensitive content type) become plain text through the shared HTML
projector, including `@Display Name` for `<at>` mentions and entity decoding after
script/style removal. Text bodies and display names retain literal markup and entities;
all paths strip control and bidi characters. The reader skips system and deleted
messages and returns malformed messages for a typed parse refusal. Sender claims come from
`from.user`; dates, stable message IDs, conversation signals and reply thread keys
remain unverified. Parsing uses bounded raw JSON, ignores `native` and never follows
attachment URLs. Chat and channel conversation IDs have separate namespaces.
Adaptive Card attachment detection extracts `data.envelope` through the shared
JSON-LD decoder; conflicting, malformed or oversized carriers refuse the message.
Ordinary cards without the envelope remain human observations. Parsing never
verifies signatures or grants authority.

The descriptor uses the existing capability RDF mapping. Its description states
chat read/send and channel read support; a 403 during channel discovery or reading
marks channels unavailable while chat ingestion continues. This observation is
sticky for the reader instance; construct a reader per account/tenant and recreate
it after changing consent. Channel sends, delivery receipts and guaranteed history
are unsupported; owner rate allowances remain zero.

`./graph-teams/send` alone exports `createGraphTeamsSend({ account, recipients,
verify, verifyApproval, attachmentIdFor?, footer?, now?, transport? })`. Trusted actor-to-chat pins
are snapshotted. The approved canonical JSON wire binds the account, chat and exact
request. `POST /chats/{id}/messages` receives an HTML body containing the visible text
with `& < > " '` escaped, followed by `<attachment id="…"></attachment>`, and an
`application/vnd.microsoft.card.adaptive` attachment with the same ID and visible text,
the required footer, and hidden `data: { envelope }` containing the signed JSON-LD.
Card content is serialized JSON. The attachment ID is derived deterministically from
the compact JWS; the trusted pure `attachmentIdFor(compactJws)` seam can supply stable
fixture IDs. Re-rendering checks both the ID and body reference against the approved wire.
The golden fixture uses an injected ID and normalizes only the test signature.

Real sending requires explicit `dryRun: false`, exact re-rendered bytes, a verified
current signed message, only the executor's send grant, and current owner approval.
Expiry and the synchronous authority fence are checked after transport preflight,
immediately before dispatch. Local pre-dispatch failures retain their cause in
`SendNotDispatchedError`. Explicit client/rate refusals are `ProviderRejectedError`;
server/transport failures and invalid acknowledgements remain uncertain. Acknowledgements
read only the message ID using the Teams JSON parser: its existing 64 KiB body/card
string and 1 MiB response limits apply, with shared depth/node/array bounds. Malformed
or oversized responses fail closed. As with
Graph mail, POST is never retried: there is no provider idempotency key. There is
no lookup or final-absence claim. Tests use mocked Graph and synthetic signatures.
Provider contracts: [chat messages](https://learn.microsoft.com/en-us/graph/api/chatmessage-post?view=graph-rest-1.0),
[throttling](https://learn.microsoft.com/en-us/graph/throttling).

`./mastodon` exports `createMastodonReader({ instance?, accountDomain?, tokens, transport? })`,
`MASTODON_SCOPES` and default-instance `ORIGINS`. Register the OAuth app on the
configured HTTPS instance (default `https://mastodon.social`), with
`read:notifications read:statuses write:statuses`; provision separate read and
send grants through `TokenProvider`. The binding snapshots the instance and exposes
its effective `origins`. DNS pinning, single-hop transport and redirect refusal
apply to all requests. No remote status, account, media or footer URL is fetched.
The API contracts are documented by Mastodon for
[notifications](https://docs.joinmastodon.org/methods/notifications/),
[conversations](https://docs.joinmastodon.org/methods/conversations/) and
[statuses](https://docs.joinmastodon.org/methods/statuses/).

Ingest polls notifications and conversation snapshots with read grants only.
Account- and instance-scoped cursors retain the current endpoint and validated
provider `Link` pagination URL. Each request asks for one record; a call makes at
most 80 requests and respects aggregate item/byte bounds. An item that cannot fit
remains at the cursor for the next call; if it cannot fit alone, the call refuses.
Completed scans restart on the next poll. Stable IDs allow the importer to deduplicate
repeated notifications and conversation last-status snapshots. This conservative
poller does not reconstruct all historical turns from a conversation snapshot.
Deleted last statuses are skipped. Local acct handles are qualified by the trusted,
snapshotted `accountDomain` (a bare domain, defaulting to the instance host). Set it to
the server's `LOCAL_DOMAIN` when its API is served on a separate `WEB_DOMAIN`, as in
[Mastodon's split-domain configuration](https://docs.joinmastodon.org/admin/config/#web_domain).
Fully qualified remote accts retain their own domain; account domains never change
the allowed API origin or trigger requests. Parsing ignores `native`, projects HTML to plain
text, strips controls and retains raw-byte provenance. Sender claims and footer
links remain unverified observations; no structured proposal is extracted.

`./mastodon/send` exports executor-only `createMastodonSend({ instance?, account,
recipients, verify, verifyApproval, now?, transport? })`. Actor-to-acct pins are
snapshotted and must round-trip through Mastodon's outbound mention grammar after
domain normalization. Pins with ports (including explicit `:443`) are rejected at
construction because the mention parser consumes only the account before the port.
Rendering builds one recipient mention, a deterministic kind/body
summary and `AGENT_FOOTER`, refusing statuses over the existing 256-byte local
ceiling. Body `@` characters become `＠` so they cannot add recipients. Visibility
is always `direct`. Longer logical messages must use another carriage; the binding
does not truncate signed terms or raise the profile limit.

The local wire is a canonical JSON send plan (`application/vnd.jeswr.mastodon-status+json`)
containing the instance, account, compact JWS and exact `{ status, visibility }`
request. Its digest binds all those fields to owner approval. The signed evidence
stays local; Mastodon receives only the request object, so carriage remains
footer-only. Transmit re-verifies the signed payload, re-renders the plan, checks
account and validity, obtains only a send grant and requires strict owner approval.
Validity is checked again after credential and approval awaits. Sending defaults
to dry-run, with no credentials or network activity. The request uses its wire
digest as `Idempotency-Key`; there are no automatic retries. Definitive 400/401/403/404/422
responses are rejections; other failures and malformed or non-direct acknowledgements
remain uncertain. There is no lookup or final-absence claim.

The Mastodon capability descriptor advertises `federated: true`,
`endToEndEncrypted: false`, footer-only carriage, no delivery receipts, no promised
history window, and zero owner rate limits. Direct visibility still permits
federation between instances and provides no end-to-end encryption.

`./discord` exports `createDiscordReader({ tokens, gateway })`, `GATEWAY_INTENTS`,
`DISCORD_INTENTS` and `ORIGINS`. It requests exactly `GUILD_MESSAGES`,
`DIRECT_MESSAGES` and `MESSAGE_CONTENT` (37376). Enable the privileged message
content intent in Discord's developer portal and obtain approval where required.
The reader accepts bot-visible guild channels and bot DMs. It cannot read a user's
personal DM inbox; bots cannot DM users who do not share a server. These limitations
are also in the capability descriptor's `dcterms:description`. The descriptor
advertises no structured payload, no guaranteed history and zero owner allowances.

The required `DiscordGatewaySource` is a trusted host transport, with an explicit
fixed `wss://gateway.discord.gg` origin. It owns TLS/DNS pinning, Identify,
heartbeats, reconnect/resume and a bounded, replayable event buffer per account.
It receives only a read grant, the fixed intents and frozen account/bounds.
This package does not open an unguarded WebSocket or supply a socket lifecycle.
The outer cursor binds its checkpoint to an account. Batch limits include ignored
control frames and other dispatches, and oversized batches fail without advancing
the caller's cursor. `./testing` supplies `InMemoryDiscordGateway`, which snapshots
fixtures, paginates without dropping events and records no credentials.

Only `MESSAGE_CREATE` is ingested. Parsing uses the raw event bytes, validates
snowflakes and bounded JSON, strips controls, and projects content and embed
footer text into plain-text `BridgeMessage` observations. Footer URLs feed existing
legacy-bridge discovery; they are never fetched or interpreted as authority.
No embedded data is projected as a signed envelope. Channel IDs provide thread keys.

`./discord/send` exports `createDiscordSend({ account, recipients, verify,
resolveProposal, verifyApproval, footer?, now?, transport? })`. Trusted actor-to-channel
pins select existing guild or bot-DM channels; sending never opens a user DM.
Rendering verifies the signed proposal locally, emits a deterministic human summary
in `content`, the configured J2 footer in `embeds[0].footer.text`, disabled mentions,
and a provider-native nonce binding the signed proposal, rendered body and pinned destination.
The wire is `{ channel, request }`: the channel is shown in the approval preview and is
the URL path, and only the canonical `request` is posted.
No signed envelope is transmitted. `resolveProposal(wire)` must retrieve the
signed proposal from the executor's local outbox by digest so transmission can
re-derive and check all approved bytes even after a process restart.

Real sending requires `dryRun: false`, the configured account, exact wire bytes,
fresh signed content, a separate `TokenProvider.send` grant and current owner
approval. The guarded request uses `POST https://discord.com/api/v10/channels/{id}/messages`
with bot authentication, refuses redirects and never retries. Explicit client and
rate-limit refusals throw `ProviderRejectedError`; server/transport failures and
malformed acknowledgements remain uncertain. There is no lookup or `finalAbsence`.
Dry-run invokes no outbox callback, approval, credential provider or transport.

`./matrix` exports `createMatrixReader`, `createMatrixCrypto`, `parseMatrixMessage`,
`matrixOrigins`, `MatrixRoomError` and the `MatrixCrypto`, `MatrixOutgoingRequest` and
`MatrixOutgoingType` types (A-027 / sst-dpn). The reader pins `account`,
`homeserver` (an HTTPS origin) and `userId`. Its runtime origins are derived from that
trusted configuration; there is no homeserver discovery or redirect following.
Credentials come exclusively from `TokenProvider.read` (the matching device provider
from `@jeswr/agent-credentials/matrix` can be supplied structurally).

Each poll fetches the user's `m.direct` account data, sends its room allowlist in the
`/sync` filter, and checks it locally even if the server ignores the filter. Same-sync
`m.direct` updates supersede the snapshot; additions cause a retry from the previous
checkpoint with a fresh filter, so a newly direct room cannot lose filtered-out events.
Responses and cursors keep the 1 MiB byte cap. Response depth, node, array and
string bounds follow the byte cap. Cursor depth allows bounded pending events
inside their array. Individual events keep the 64 KiB,
depth 16, 50,000-node, 512-array-entry and 65,536-character string bounds.
An event outside those bounds returns one `bounds-exceeded` refusal with its ID
and the digest of its serialized bytes. If serialization fails, the digest comes
from the room ID and event ID. Events are judged before serialization.
Refused event bodies are never saved in the cursor.
This applies to sync timelines and backfill. Pending events and refusals share
the 512-entry cap. Refusals count toward the caller's item bound and stay in the
cursor until returned. Older cursors without refusals still load.
There are at most 512 direct rooms. A smaller caller byte bound still leaves an
ordinary event pending and fails the call when that event cannot fit alone.
The opaque account/homeserver/user cursor buffers pending ciphertext until the caller's
item and aggregate byte bounds are drained. It never advances past a missing key or
malformed/truncated DM timeline: `MatrixRoomError.roomId` identifies the failed room,
and the caller must retain its previous cursor. Bridge state that conflicts or names no
supported bridge does not fail the room: `parse` refuses each event it leaves unattributed,
unless the event turns out to have the envelope content key.
Bridge state outside the event bounds also leaves later events unresolved.

Limited timelines are never skipped silently. On the first sync (no cursor), a limited
timeline is the baseline: the events it returned are delivered and earlier history is
not fetched (the descriptor's `historyWindow` is `P0D`). On an incremental sync, a
limited room is backfilled with `GET /rooms/{id}/messages?dir=b&from=<prev_batch>&to=<since>&limit=100`
and the same event-type filter, following `end` until `end` is absent (or repeats the
`from` token), using only the read grant on the pinned homeserver. As the client-server
spec says for `/messages`, an empty chunk that still carries `end` does not mean the gap
is closed, so pagination continues. `prev_batch` and `end` are
validated as sync tokens. Backfill is bounded at 20 pages per room and by the 512-event
pending cap (counting the sync timeline). Backfilled events are delivered first, in
chronological order, deduplicated by `event_id`, and bridge state found in them applies
in order after the room's state block. The state block describes the room after the gap,
so when the gap itself contains a bridge state event, the backfilled events are classified
from the gap's own bridge state only, and the state block applies before the sync
timeline; a gap event before that state change is then not labelled bridged by room
state (its sender's ghost name still counts). A page bound or cap overrun, a malformed token or
chunk, or any `/messages` failure throws `MatrixRoomError` with `failure: "gap-too-large"`
(inherited `reason: "bounds-exceeded"`) and the cursor is unchanged. The reader option
`acceptGap(roomId)` lets an operator skip one room's gap explicitly: only a return value
of exactly `true` skips it, the room's sync timeline is then delivered without the gap,
and every other room is still refused. A throwing hook refuses.
Joined and left DM timelines share these checks; a room delta without a timeline is empty.
Decrypted plaintext outside the event bounds returns a `bounds-exceeded` refusal
with the raw event's digest. The event and its bridge hint leave the pending cursor.
This applies on either decrypt attempt. Other decryption failures keep the checkpoint.
On those failures, the reader synchronizes crypto changes and retries once, retaining
the pending ciphertext and delivery checkpoint. Any timelines returned during that crypto
sync are read again after pending delivery drains, so later key delivery cannot skip messages.
The live reader retains a separate crypto sync token for the blocked delivery batch,
acknowledging applied to-device messages so queued keys can continue arriving on retries.

The host initializes the Rust SDK's `OlmMachine` with the provisioned device identity
and private persistent crypto-store path, then supplies `await createMatrixCrypto(machine)`.
The adapter applies sync to-device events, device lists, key counts and fallback-key
metadata before decrypting timelines. Before both crypto sync calls, the reader drops
to-device events deeper than the per-event depth limit. Their size limits stay unchanged.
Real key events are shallow, so no usable keys are lost. The adapter does no network
I/O of its own. Its `outgoing()`
returns the machine's pending key-upkeep requests, restricted to keys upload, keys query,
keys claim and to-device (`MatrixOutgoingRequest`, types `keys-upload`, `keys-query`,
`keys-claim`, `to-device`); signature uploads, room-message requests and key backups are
withheld. To-device requests are further limited to the event types `m.room.encrypted`,
`m.room_key_request`, `m.dummy` and `m.room_key.withheld`; others (for example
verification or secret-sharing messages) are withheld by `outgoing()` and refused by the
endpoint mapping. `markSent(id, type, response)` reports the homeserver's JSON response back.
After every `receiveSync` (the main sync and the crypto-only sync that retries a blocked
decrypt), the reader sends up to 64 of those requests in order through the pinned
homeserver with the read grant: `POST /keys/upload`, `POST /keys/query`,
`POST /keys/claim` and `PUT /sendToDevice/{eventType}/{txnId}`. No other endpoint is
reachable from this path. A request with another type, an invalid ID, transaction ID or
a missing or non-allowlisted event type, or a body that is not a bounded JSON object refuses before any credential is
requested. A failed request or a non-JSON response fails the poll without advancing the
cursor and leaves that request unmarked, so the machine offers it again next poll.
The host owns machine shutdown and serialization of that device's sync loop; a reader
and a sender sharing one machine should not run concurrently.
The SDK's native library must be provisioned separately: repository policy
(`ignore-scripts=true`) disables its postinstall downloader. Unit tests always use fakes.
Two real Rust session suites run when that native library is present and skip otherwise,
saying so in the suite name: `test/matrix-native.test.ts` (one machine) and
`test/matrix-crypto-session.test.ts`, where two in-memory machines exchange keys through
a fake homeserver driven by the reader's upkeep requests, share a Megolm room key, and
the reader decrypts and parses the message; the same ciphertext presented for another
room fails. They use synthetic identities and no provider or real credentials.

Inbound text uses `matrix-chat-to-pod`'s `matrixEventToCanonical` before becoming a
BridgeMessage. It keeps the room as thread key, plain text and ciphertext raw digest;
HTML is never exposed as rendered content. For encrypted events, `native` is bounded
decrypted event JSON, and parsing checks its room/event/sender against the ciphertext.
Edits, redactions, media and other non-message events refuse as new text statements.
The envelope content key supplies unverified JSON-LD only; decryption and parsing grant
no agent identity or authority. `MATRIX_CONTENT` retains its exported constant name
but now advertises the brief's `matrix-event/0.1` carriage ID.

`./matrix/send` exports `createMatrixSend({ account, homeserver, userId, recipients,
bridgeRooms?, encryptedRooms?, tokens, verify, verifyApproval, eventIdFor?, crypto?, footer?, now?, transport? })`.
`recipients` pins actors to rooms. The exact approved JSON wire contains the room ID,
`txnId` equal to the signed proposal ID, and deterministic `m.text` content with the
required footer and (for native Matrix rooms) `org.jeswr.agent.envelope`. The room,
transaction ID, body and carrier all participate in the digest and are re-derived
before transmission.

Real transmission requires explicit `dryRun: false`, the pinned sender account,
verified signed content, current validity, a `TokenProvider.send` grant and
`verifyApproval(wire, account) === true`. The executor must check the current mandate,
halt/limits and owner approval bound to this exact wire/account in that callback;
capability metadata is never authorization. Validity is checked again after credential
and approval awaits. Dry-run obtains no credentials and makes no requests.

Before sending, a bounded `GET /rooms/{id}/state` using the executor-supplied send
grant reads the room. Unreadable or malformed state refuses. A room without
`m.room.encryption` gets the reviewed content as plaintext
`PUT /rooms/{id}/send/m.room.message/{proposalId}`, exactly as before.

`encryptedRooms` pins rooms that must be encrypted, so a homeserver cannot downgrade
them by leaving `m.room.encryption` out of the state it returns: a pinned room whose
state lacks that event refuses before any key or message request, with or without a
crypto adapter. It defaults to every `bridgeRooms` room (bridge portals must be
encrypted); an explicit set, including an empty one, replaces that default. A room this
binding has once seen encrypted stays pinned for the binding's lifetime.

A room with `m.room.encryption` (any state key) is never sent plaintext. Without a
`crypto` adapter it refuses. With one, the algorithm must be `m.megolm.v1.aes-sha2`,
the sender must be a joined member, and the room may have at most 512 joined members,
all valid user IDs; otherwise it refuses before any key request. `verifyApproval` must
then return `true` before any key request, since claims spend recipients' one-time keys
and a room key reaches their devices. The binding then calls
`crypto.shareRoomKey(roomId, joinedMembers, send)`, which tracks the members, sends the
key query, claims one-time keys for missing Olm sessions and sends the Megolm room key
to their devices (`POST /keys/upload|query|claim`, `PUT /sendToDevice/...`, the same
allowlist as the reader, under `io.tokens.send`, with validity and `io.assertAuthority()`
checked before each request; none carries message content). It then encrypts the
reviewed content with `crypto.encrypt(roomId, "m.room.message", content)` and sends
`PUT /rooms/{id}/send/m.room.encrypted/{proposalId}`, the same transaction ID. Only a
Megolm envelope may leave: the result must have algorithm `m.megolm.v1.aes-sha2`, a
base64 `ciphertext` and no keys beyond `algorithm`, `ciphertext`, `sender_key`,
`device_id` and `session_id`, or the send refuses. `verifyApproval` and expiry are
checked again before that final request, as for plaintext. The approved wire stays the
plaintext content, so review, digest and validation are unchanged. Failures in key
sharing or encryption happen before dispatch (`SendNotDispatchedError`); a retry
re-encrypts under the same transaction ID, which the homeserver deduplicates.
`createMatrixCrypto(machine, { roomKeySharing })` chooses which member devices receive
room keys: `all-devices` (default; reaches devices without cross-signing, such as bridge
bots) or `identity-based` (only devices their owner signed, per MSC4153). The descriptors
keep `endToEndEncrypted: false`, since a room may be unencrypted, and their `description`
says encrypted rooms are Megolm-encrypted when the sender has a crypto adapter and
refused without one. The real-session suite sends through `createMatrixSend` into an
encrypted room, the recipient's reader decrypts and parses it, and lookup decrypts the
sender's own event.
Transmit never requests `options.tokens.read` or a construction-time send grant;
both preflight and the send request use only `io.tokens.send`. Lookup remains read-only.
The provider's transaction ID supplies idempotency; this binding never
retries sends. Malformed acknowledgements and ambiguous HTTP failures remain uncertain.

Lookup obtains a known event ID from `eventIdFor(proposalId, account)`, which the
executor should supply from persisted outbox evidence. It uses only read credentials
for `GET /rooms/{id}/event/{eventId}`, requires the pinned Matrix sender and exact
reviewed content, and can use the supplied crypto adapter for encrypted copies.
Lookup remains valid after proposal expiry. Missing IDs, 404s, unreadable or changed
events return `unknown`. It never claims `absent` and leaves `finalAbsence` unset
(the contract's false value), so a miss cannot authorize another send.

### Signal and WhatsApp over Matrix (A-044 / sst-hhc)

`./matrix` also exports `detectMatrixBridge`, `describeMatrixBridge` and
`MatrixBridgeChannel` (`"signal" | "whatsapp"`). The reader recognizes mautrix ghost
MXIDs (`@signal_<id>:server`, `@whatsapp_<id>:server`, also with a leading underscore)
and `m.bridge` / legacy `uk.half-shot.bridge` room state with `content.protocol.id`
`signal` or `whatsapp`. These are unverified routing hints. Sender handles remain
Matrix MXIDs, room IDs remain thread keys, and raw event bytes remain the provenance
anchor. Double-puppeted senders are classified using room state. Conflicting
or unsupported bridge state refuses the events it leaves unattributed; a malformed state
event (not an object, or without a `state_key`) refuses the room and retains the
checkpoint.

Sync requests include bridge state and `full_state=true`, so incremental polls do
not depend on a process-local state cache. Timeline state changes apply in order;
per-event hints survive in the bounded cursor until delivery. The optional bounded
`native` JSON wrapper `{ bridge, event }` transports those hints alongside plaintext
or decrypted content without altering `raw`. Existing A-027 cursors remain readable.
The reader still imports only `m.direct` rooms; linking a bridge does not authorize
group or history ingestion. Text without a Matrix envelope remains an observation.
When the native envelope key is present, the parser treats it as a Matrix carrier
and either decodes it or returns a typed refusal, regardless of the bridge hint.

`describeMatrixBridge(channel, credentialState)` returns a descriptor with
`binding: "matrix"`, the logical channel, its `signal-footer/0.1` or
`whatsapp-footer/0.1` carriage, `structuredPayload: false` and
`endToEndEncrypted: false`. The 64 KiB limit is a local wire ceiling, not a remote
provider guarantee. Rate limits remain zero until the owner supplies authority.

For sending, configure `bridgeRooms: new Map([[roomId, "signal"]])` (or `"whatsapp"`)
alongside the existing trusted recipient pins, then render with `SIGNAL_FOOTER` or
`WHATSAPP_FOOTER`. Only the human summary and configured URL footer cross the bridge;
the compact JWS stays in the executor's reviewed local wire, outside `content`.
Validation re-derives both copies. The pre-send state check must match the pinned
bridge; native Matrix carriage to a room that becomes bridged is refused. Dry-run,
signature, freshness, current mandate/approval, credential separation and lookup
rules remain required. Matrix acceptance/lookup confirms only the Matrix event,
not remote Signal/WhatsApp delivery. Encrypted portals (mautrix `encryption.require`)
receive the footer-only content Megolm-encrypted, as for native encrypted rooms.

See the [hosted bridge device-linking runbook](docs/hosted-matrix-bridges.md) for A-028
setup and revocation. Tests use sanitized event-shape fixtures and fake transports;
they never link accounts or contact live messaging providers.

Google Workspace accounts reuse these Gmail factories and the `gmail` binding id.
Both factories accept `tenant: "ODI"` for ODI or `tenant: "google_workspace"` for
other managed accounts; omit it for personal Gmail. Tenant context is captured
at construction and affects setup guidance only.

`./gmail` exports `mapGmailError(error, tenant?)` and `GmailSetupRequiredError`.
An exact `admin_policy_enforced` code maps to `state: "setup-required"` and
`detail: "ask ODI admin to allow-list client id"` for ODI (otherwise Google
Workspace admin). `access_denied` maps to the same state with a consent-review
detail; it does not by itself identify an admin policy block. The mapper accepts
an exact code string or `{ error: code }`, discards provider descriptions, and
returns `undefined` for unrelated errors. A credential/OAuth integration can use
this pure mapper after validating its callback; it adds no OAuth network origins.

Read and send credential failures and HTTP 400/401/403 OAuth error bodies use the
same mapping automatically. `GmailSetupRequiredError` extends `ProviderRejectedError`
and exposes `state`, `code`, and `detail`; callers can persist the state separately
from the explanatory detail. Lookup still returns `unknown` on setup failures.
The A-036 registry importer already corrects ODI email's provider to
`google_workspace`, preserving the Microsoft provider for Teams. See the
[Workspace allow-list runbook](../../docs/runbooks/workspace-allowlist.md) for admin setup.

### A2A and MCP send carriage (Brief 60-80d / sst-ans.30)

`./a2a/send` exports `createA2aSend(options)` and `./mcp/send` exports `createMcpSend(options)`.
Both are executor-only send halves (layer lint refuses other importers, including the daemon)
that carry a gate-released compact JWS, byte for byte, in the reference bindings' framing:

- A2A: the reference `a2aRequest` JSON-RPC `SendMessage` body, with the message ID as both
  JSON-RPC `id` and `messageId`, one data part `{ data: { bytes, mediaType }, mediaType }`
  whose bytes are `{"format":"awp-jws-compact/0.1","jws":…}` as
  `application/vnd.answerable.signed+json`, and the `A2A-Version: 1.0` and
  `A2A-Extensions: https://w3id.org/jeswr/awp#message-format/v1` headers. A2A sends no
  channel credential.
- MCP (revision 2026-07-28): `server/discover`, then `tools/list`, then one
  `tools/call` of `answerable_exchange` with the same copy as `arguments`. Discovery must
  name the revision, a tools capability and a server name and version. The tool list
  must be complete and hold exactly one tool, `answerable_exchange`, whose input and
  output schemas equal the reference message schema. Its description is dropped
  unread. Any other answer refuses before the call. All three requests carry
  `Authorization: Bearer <TokenProvider.send access token>`. Each binding reaches one
  tool server (`peer`), and the send grant must name that endpoint exactly as its
  `resource` (RFC 8707): a grant for another resource, or without one, is refused before
  any request, so the credential never reaches another server (TR-7). The executor's
  authority fence (`io.assertAuthority()`, plus the signed message's freshness) runs
  immediately before each of the three requests; only `tools/call` counts as dispatch,
  so a refusal during discovery or listing leaves the send not-sent.

The wire (`application/vnd.jeswr.a2a-request+json` or `…mcp-request+json`) is the
canonical JSON of `{ endpoint, request }`. The peer is selected by the signed
`to.actor` from operator-pinned `PinnedPeer { actor, endpoint }` entries; message content,
agent cards and responses never supply an endpoint. Endpoints must be absolute `https`
URLs without credentials, query or fragment (`transport.allowLoopback` admits `http`
loopback for tests only). The scoped fetch refuses redirects. `transmit` re-reads the
wire, re-verifies the signature with the injected local `verify`, and requires
the signed payload, the proposal and the request to agree before dispatch.

Options: `{ account, verify, receiveReply, now?, maxResponseBytes?, transport? }`.
Responses are read up to `maxResponseBytes` (default 64 KiB, at most 1 MiB). The bound
is applied by the origin-scoped transport while it reads the network body
(`OriginFetchOptions.maxResponseBytes`), so a larger declared or streamed body is
cancelled at once, and the attempt stays uncertain.
The response is carriage only (TR-8): HTTP status, A2A task state and MCP
`isError` carry no verdict. The send half hands the bounded
`CarriageResponse { status, headers, body }` and the `SentMessage { id, conversation,
recipient, endpoint, resource? }` (`resource` is the MCP grant's) to `receiveReply`,
which must pass any signed copy to the host's inbound gate correlated with `id` (TR-4)
and report `{ admitted }`. The executor records the send as `accepted` (delivered) when
the gate admitted a reply, or when a 2xx body is a JSON-RPC 2.0 `result` for the sent ID
with no `error` whose result is structurally valid: for A2A exactly one message
(`messageId`, `ROLE_USER` or `ROLE_AGENT`, and `parts` whose every entry is exactly one
of `text`, `raw` or `url` (string), `file` (a string `uri` or `bytes`) or `data` (object), with optional
`mediaType`, `filename` and `metadata` only) or one task (an `id` and a `status.state` from
the A2A 1.0 `TaskState` enum, with any `status.message` itself valid); for MCP a completed
tool result (`resultType: "complete"`, a `content` array in which `text` has a string
`text`, `image` and `audio` have string `data` and `mimeType`, `resource` has a `resource`
object with a string `uri` and a string `text` or `blob`, `raw` parts are base64, `type` is a string, and `resource_link` has string `uri` and `name`, any other type
refusing; `isError` absent or exactly `false`). Anything else, including `result: {}`, a partial result, a string `isError`, a
JSON-RPC error, a body that is not JSON-RPC, another ID or a hook failure, is uncertain.
The send grant is read once per attempt (`access`, `accessToken`, `resource`), and only
that snapshot is checked and presented on every request. Neither
path asserts that the peer acted. The daemon's `createCarriageReplies(gate)` supplies
both hooks.

The reference bindings make no idempotency guarantee, so neither send half advertises
`lookup`, `finalAbsence` or `idempotentResend`: an unresolved attempt stays uncertain for
the operator, and any retry the executor makes resends identical bytes under the same
message ID. The base64 copy is bounded at 16 KiB (the reference string bound), so larger
signed messages refuse before rendering.

### Slack, Bluesky, Telegram and Messages

These adapters require injected transports. No default network, socket, database or
Messages integration is configured. Each HTTP binding requires both `transport.createTransport`
and `transport.dnsLookup` and uses the existing scoped fetch with redirect refusal.
Never log credentials or Telegram request URLs. Use a separate instance and private
cursor per account and configuration. Cursors can contain pending messages. Persist
them only after processing the batch and deduplicate stable IDs on replay. Provider
pages and cursors are bounded, individual JSON messages cap at 64 KiB, and a smaller
caller byte limit cannot silently discard the next item.

Each executor-only `./<binding>/send` factory accepts `account`, a pure local signed
message `verify`, a current `verifyApproval(wire, account)` and optional `now`.
The local canonical wire binds the sender account, route, exact request and compact
JWS. Only the request reaches the transport. The destination-first preview is derived
from the bounded wire and rejects extra fields, incorrect links and mismatched copies.
Validation and transmission verify and rederive the approved bytes. Only explicit
`dryRun: false` allows dispatch. Approval must return true, and the synchronous
executor fence and freshness check run immediately before the effect. HTTP sends
use only `io.tokens.send`. No adapter retries a send or asserts final absence.
The three footer-only services limit visible text, including `AGENT_FOOTER`, to 256
UTF-8 bytes. Larger messages require a different carriage.

#### Slack (A-029)

Use `./slack`'s `createSlackReader` once per workspace with `teamId`, `userId`,
`channels`, `account`, `transport`, `tokens`, `sleep(ms)`, optional `now`, a
`SlackSocketSource` and the injected legacy `slackEventToBridgeMessage` as
`parseSlack`. Supply `ownAppId` and `ownBotId` if accepting foreign app messages.
Uncomparable or own app identities retain the legacy loop-prevention refusal.
The host owns `apps.connections.open`, WebSocket pinning, acknowledgements and
replayable buffering. The `socket` grant from `@jeswr/agent-credentials/slack` is
only for the host to open Socket Mode. History uses the workspace read grant.

On disconnect the reader waits one second, requests one reconnect at the previous
checkpoint and scans history again. It reads up to 50 socket frames and one
50-message `conversations.history` page per poll. The history cursor advances its
per-channel timestamp only after the newest-first scan completes. Read HTTP 429s
with integer `Retry-After` allow two retries within 30 seconds per page.
The raw inbox projection is the JSON message row with the pinned channel. It combines
matching metadata notifications with their human copy within a batch. Extracted
JSON-LD remains unverified. A Slack Connect sender from another team, or copies
of one message with conflicting senders, text or metadata, produce one body-free
`malformed` refusal for that ID. Refusals count toward the item limit and advance
the checkpoint alongside other messages. The Socket Mode callback itself must
still identify the configured workspace.

`createSlackSend` takes the same workspace pins, timing and history credentials,
plus `recipients` mapping signed actors to channels. `chat.postMessage` carries the
shared metadata field, matching plain text blocks and a context footer. Its stable
`client_msg_id` binds the sender, workspace, channel, message and exact request.
Lookup checks up to five read-only history pages for the matching sender, ID, visible
content and metadata, even after expiry. A miss or unverifiable copy remains unknown.

#### Bluesky (A-031)

`createBlueskyReader` on `./bluesky` takes `account`, the signed-in account's
`ownerDid`, `tokens`, `transport`, a canonical HTTPS `pds` origin and configured
`conversations`. Supply the DID separately from the opaque account ID. Start with a
fresh cursor when upgrading from the reader without this pin. A scan pages
`app.bsky.notification.listNotifications` followed by `chat.bsky.convo.getMessages`
per conversation, one page per call. Each stream scans newest first until it
reaches the previous scan's first notification (`indexedAt` plus ID) or chat
message ID. The cursor saves that position after all pending items drain.
The owner's own notifications and sent messages advance the scan without
entering the inbox. If a previous position disappears, the scan can replay
older items, so deduplicate by stable ID.

Both reads and `createBlueskySend` use the pinned PDS. Only chat requests set the
`atproto-proxy` header for `did:web:api.bsky.chat#bsky_chat`. The sender's
`recipients` pins actors to existing conversations. The `sendMessage` link facet
covers the card URL in the footer using UTF-8 byte offsets.

#### Telegram (A-034)

`createTelegramReader` on `./telegram` requires `account`, `tokens`, `transport`,
a positive numeric `ownerChatId` and an idempotent `onTurn` callback. Bot API
`getUpdates` long-polls for five seconds. Only text in the owner's private chat from
that same non-bot user reaches the control conversation. No items enter the generic
inbox. A failed callback prevents checkpoint advancement. Persist turns by message ID.
`createTelegramSend` pins the signed `ownerActor` and the same `ownerChatId`.
It uses `sendMessage` with a UTF-16 `text_link` entity. No MTProto access is provided.

#### Messages (A-043)

`createIMessageReader` on `./imessage` and `createIMessageSend` refuse construction
outside macOS. Tests inject `platform`. Pin one `service` per instance (`iMessage`
or `SMS`). The host provides `source.readOnly` over a private read-only chat.db
snapshot, with direct conversations joined to handle.id, filtered by service and
ordered by increasing message ROWID. Return at most the requested limit after
`afterRowId`. Use decimal strings for Apple epoch nanoseconds. The fixture exercises
plain text and one bounded NSAttributedString typedstream layout, including short
and extended UTF-8 lengths. Unknown archives produce body-free refusals.

Inject `hashHandle` bound to the registry's private HMAC salt. Only the redacted
projection reaches the raw item, with a lowercase 64-hex-digit handle hash and no
archive attributes. Sender `recipients` pins actors to these hashes. The local
`dispatch` callback receives only service, hash and visible text. A future host
must pre-pin the private address mapping, initiate the effect synchronously on entry,
pass arguments as data and return an opaque acknowledgement. The adapter opens no
files or processes and acquires no network grant. Full Disk Access and Automation
remain host responsibilities.
