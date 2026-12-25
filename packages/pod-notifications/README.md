<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Claude Opus 5.5 -->

# @jeswr/pod-notifications

> **Experimental — AI-agent-generated.** Subscriptions, polling, WebSockets, StreamingHTTP, LWS SSE, webhook relay and NSS (T-040–T-043).

One storage-scoped change API for Solid and LWS. Private at version 0.1.0; Node.js >=24.
Design of record: SDK core `ADR-005-live-updates.md` and ADR-001 D4.

```ts
import { createNotifications } from '@jeswr/pod-notifications';

// storage is the public StorageClient returned by createPodClient().
const notifications = createNotifications({ fetch: authenticatedFetch, storage });
const subscription = await notifications.subscribe([storage.root], {
  hot: [noteUrl], // Observe this resource's ETag as well as container membership.
  pollIntervalMs: 30_000,
  signal: abortController.signal,
});
const unsubscribe = subscription.on('change', (event) => {
  // An invalidation hint: re-read event.object with your storage client.
  console.log(event.type, event.object);
});
// Alternatively: for await (const event of subscription) { ... }
unsubscribe();
await subscription.close();
```

For views that only need refresh hints, `watchInvalidations` owns discovery, scoping,
fallback selection and the first-live/resync refresh policy:

```ts
import { watchInvalidations } from '@jeswr/pod-notifications';

const origin = new URL(topicUrl).origin;
const watch = watchInvalidations({
  fetch: authenticatedFetch,
  topics: [topicUrl], // LWS batches multiple topics; Solid subscribes per topic.
  scope: url => new URL(url).origin === origin,
  onInvalidate: event => refreshView(event.object),
  pollIntervalMs: 30_000,
  signal: abortController.signal,
});
await watch.ready;
// Own the handle immediately so unmount/logout can cancel pending discovery too.
await watch.close();
```

The caller's `scope` predicate sees HTTP(S) equivalents of WS(S) URLs. It bounds every
fetch (including discovery, listings, streams and DELETEs), the advertised notification
service and `receiveFrom`; all requests use `redirect: 'error'`. URL syntax, HTTPS/WSS
and the opt-in literal-loopback exception are checked independently of scope. Rejected
push destinations, unavailable push, unsupported subscription endpoints (404/405/410/501),
missing WebSocket constructors (including NSS) and missing LWS EventSource constructors
switch permanently to polling at `pollIntervalMs`. Transient push failures retain SDK
reconnection. Inject `socketFactory` or `eventSourceFactory` to supply a missing transport.
`push: false` forces polling. A zero interval disables every polling fallback.

One fresh discovery supplies both storage and the first push connection; reconnects
rediscover. With a resolved storage, polling diffs ETags and membership and reconciles
after its baseline. If discovery fails or its claimed storage cannot contain the scoped
topics, the watcher instead emits full-refresh `Update` hints for each topic every interval,
without repeating discovery or making further requests. This keeps already-readable
collaborator resources current even without discoverable storage metadata. Refresh hints
pause offline; the next interval after coming online resumes them. A discovery/read/push 403
closes the watch; failed cleanup DELETEs remain best effort.
`ready` rejects invalid arguments; transport/discovery failures use the fallbacks above.
`close()` is idempotent, aborts pending work, fences callbacks and awaits current cleanup.
Callbacks receive `{ type, object }` hints and should arrange authoritative reads; callback
exceptions cannot stop the watch. `storage` optionally supplies a scoped discovery hint;
it never widens `scope`. Timers, clock and transport factories remain injectable.

`plan()` selects the first advertised usable channel: WebSocket, SSE, LWS webhook with a
configured relay, legacy WebSocket, then polling. It reads `storage.features.liveUpdates`
without I/O; unavailable/unknown features cannot select push. Advertised WebSocket, SSE and
legacy WebSocket and webhook relay channels use push adapters. `channel` reports the actual
transport (`websocket`, `sse`, `webhook-relay`, `legacy-ws`,
`poll`, or `null` when polling is disabled).

Push channels rediscover through the storage-client public `createPodClient` API with
a fresh metadata cache on each attempt. Solid sends an authenticated `application/ld+json`
POST per topic, using the Solid Notifications Protocol context
(`https://www.w3.org/ns/solid/notification/v1`) and the advertised WebSocketChannel2023 IRI.
LWS sends one `application/lws+json` WebSocketSubscription with all deduplicated topics and
a 24-hour expiry. Optional Solid `state`, `rate` and `endAt` fields are omitted. The
returned `receiveFrom` opens a plain WebSocket without a subprotocol or auth headers.
LWS `subscription` URLs are retained and DELETEd on disconnect/close, best effort; `close()`
awaits outstanding deletions. A late subscribe response after cancellation is also cleaned up.
Solid channels with a valid `id` or `@id` on the subscription service's origin receive the
same best-effort DELETE cleanup, including late responses. Missing, malformed or foreign
ids are ignored; server expiry remains the fallback. Caller scope also bounds these DELETEs.

HTTP endpoints must use HTTPS and sockets must use WSS. `receiveFrom` and LWS subscription
URLs must have the same host (including port) as the storage or discovered subscription
service. NSS socket hosts must equal the storage host. Credentials, fragments, controls and
backslashes are rejected. Discovery, subscription and streaming-fetch requests refuse redirects.
Set `allowInsecureLoopback: true` only for local development: HTTP/WS then require both storage
and destination to be literal loopback (`localhost`, `127.0.0.0/8`, or `[::1]`). Socket URLs
may carry short-lived tokens and are never logged.

The subscription becomes `live` once every topic socket opens. Close/error or 90 seconds
without a message (including a ping) closes the sockets and enters `degraded`/`reconnecting`.
Connection attempts also have a 90-second socket deadline. Retries sample full jitter from
an exponential ceiling starting at one second and capped at 60 seconds, applying the ADR's
one-second minimum; opening all sockets resets the retry count. A server that answers a
subscription with 404, 405, 410 or 501 does not offer it for that topic (Community Solid Server
for an access document). The subscription is retried once as usual, in case the server was only
starting, and after a second such answer every 15 minutes. Each retry rediscovers and
POSTs for fresh channel URLs. Successful reconnection emits `resync(sinceLastFrame)` so the
consumer can reconcile missed changes; the initial uninterrupted connection does not emit it.
With several sockets, the resync timestamp is the earliest last-frame time, preserved through
partial reconnects so a busy topic cannot hide a silent sibling's missed changes.
If one Solid topic fails, the subscription reconnects all topics together. Polling does not
run alongside push. Browser offline events abort requests and suspend transports/retries;
online schedules immediate rediscovery. Any discovery/subscribe/streaming-fetch 403 closes
with `forbidden`.

Solid StreamingHTTP sends one `StreamingHTTPChannel2023` POST per topic and opens each
validated HTTPS `receiveFrom` with the injected authenticated fetch. Its incremental UTF-8
reader accepts newline-delimited JSON-LD (LF/CRLF), including split code points and records,
and a final record without a newline. Blank/malformed JSON lines are ignored. Invalid UTF-8,
records over 1,048,576 UTF-16 code units, stream errors and EOF trigger fresh discovery and
subscription with the same bounded backoff and resync behavior. Close/offline cancels readers;
stale chunks cannot emit changes. The subscription is live once every stream opens.

LWS SSE sends one `SseSubscription` POST for all topics, retaining its subscription URL for
best-effort DELETE. It opens `receiveFrom` with `eventSourceFactory` (browser `EventSource`
by default; inject an implementation on Node). Factories must implement native EventSource
semantics: readyState 0/1/2 and automatic retry with the browser-owned `Last-Event-ID` buffer.
On a recoverable error (readyState 0), the client retains the same source so replay ids,
including empty-id resets, survive. State becomes degraded until `open`, then emits resync.
Native EventSource owns that retry delay; terminal source errors/close use fresh discovery
and the SDK backoff. Replay activities pass through the normalizer's five-second dedupe.

NSS discovers the storage's `Updates-Via` header on each connection attempt, opens the
validated socket with `solid-0.1`, and sends `sub <absolute-topic>` for each unique topic/hot
resource. Only exact `pub <subscribed-topic>` frames become `Update` hints (`via: legacy-ws`);
protocol banners, malformed frames and unsolicited/foreign resources are ignored. NSS shares
the WebSocket heartbeat, reconnect, offline and resync lifecycle.

Polling starts on the next timer turn with a quiet HEAD/listAll baseline, then repeats every
30 seconds by default. Its first successful cycle emits `resync(new Date(0))` after all topics
finish so consumers can refresh changes absorbed during setup. Changed non-null ETags produce
`Update`; complete membership diffs
produce `Create` with `target` and `Delete` with `origin`. Missing ETags do not imply updates;
listings still detect membership changes. A failed page never commits a partial snapshot.
Every polling HEAD and listing page requests HTTP cache revalidation through the storage API.
Polling is serial across topics and ticks, without overlapping requests. The public storage
client owns authentication, scope checks and pagination. No direct backend calls are used.

Polling and Solid container channels cover membership; LWS push subscriptions retain the
server's recursive container semantics. `depth` is best effort and does not introduce client
traversal. Add individual resources through `hot` to observe Solid content edits. Topics and
hot resources must be within the storage and are deduplicated. A zero poll interval disables
the polling fallback (`degraded`, reason `polling-disabled`, channel `null`) while still allowing
advertised push channels. Intervals must be integers between zero and 2,147,483,647 ms.

`navigator.onLine === false` suspends polling and aborts in-flight work. The browser's `online`
event starts immediate reconciliation; successful reconciliation emits `resync` with the offline
start time. Without browser connectivity globals, polling proceeds normally. Network/list
failures retry at the next interval; forbidden responses close with reason `forbidden`.
A HEAD reporting `not-found` (404/410) records absence and permits resync. Container listings
still emit membership deletions. After the quiet initial observation, a watched topic disappearing
emits `Delete` and reappearing emits `Create`, even without ETags. Repeated absence is quiet.
Reappearing containers commit a fresh membership baseline only after every listing page succeeds.
Watching a resource both individually and through its parent can produce both presence and membership hints.
`close()` and signal abort release timers/listeners, abort requests and settle iterator waiters.
Observers can unsubscribe; observer exceptions are isolated so they cannot interrupt cleanup
or other consumers. Iterators observe changes from their creation, independently; iterator
return detaches only that iterator.

The internal `createChangeNormalizer({ storageId, isWithinStorage, via, now? })` returns a stateful function
accepting decoded Solid AS2 or LWS Notification objects. Use the description's canonical
`id` for `storageId`, which may differ from its LWS root. LWS activities may be an object or
array; a foreign storage id drops the envelope. Objects, targets and origins must be absolute,
credential-free, scoped HTTP(S) URLs. Unknown verbs/malformed activities are ignored; optional
foreign target/origin values are omitted. Compact and expanded AS2 verbs are accepted.
`published` defaults to the injected clock; invalid supplied dates are dropped. The normalizer
preserves the raw message and ETag `state`, and deduplicates accepted publisher-supplied ids
for exactly five seconds. Activities without a usable publisher id receive a fresh id within
the normalizer and are always delivered, even when their object and timestamp match. Create
a normalizer per subscription.

`./testing` exports `FakeTimers` (`now`, async `advanceBy`, `pending`), `FakeWebSocket` and
`FakeEventSource`. The transports expose explicit open/message/error/close events, listener
counts, socket sent frames and SSE event ids. Inject factories, `timers`, `now`, and `random`
through `createNotifications`. `./channels/poll` exposes the low-level `createPollChannel`
adapter; `./channels/websocket2023` and `./channels/lws-websocket` expose
`createWebSocket2023Channel` and `createLwsWebSocketChannel` with `WebSocketChannelOptions`.
`./channels/streaming-http`, `./channels/lws-sse` and `./channels/legacy-ws` expose
`createStreamingHttpChannel`, `createLwsSseChannel` and `createLegacyWebSocketChannel` with
`PushChannelOptions`. `FakeEventSource.reconnect()` models a recoverable drop and returns the
native replay headers while retaining the source. The solid-offline notification
implementation remains intact until T-062.

```sh
pnpm --filter @jeswr/pod-notifications run lint
pnpm --filter @jeswr/pod-notifications run build
pnpm --filter @jeswr/pod-notifications run typecheck
pnpm --filter @jeswr/pod-notifications run test
```

Behavioral/adversarial tests enforce 100% statement, branch, function and line coverage.

For LWS webhook-only servers, configure the notification-relay app and supply the session
ID token explicitly. Relay traffic uses a separate fetch so storage access tokens are never
sent to the relay:

```ts
const notifications = createNotifications({
  fetch: authenticatedPodFetch,
  storage,
  relay: {
    url: 'https://relay.example',
    getIdToken: async (signal) => sessionIdToken, // Refresh through your session adapter.
    // fetch: relayFetch, // Optional; defaults to globalThis.fetch.
  },
});
```

The relay registers the canonical storage description id, returns an inbox capability, and
receives one batched LWS WebhookSubscription. The browser opens a native EventSource with
the returned stream capability. Native reconnects retain Last-Event-ID and request the
relay's 15-minute replay buffer; terminal errors rediscover/register/subscribe with backoff.
`resync` also fires after recoverable drops: reconcile ETags because replay retention is
bounded. Closing/offline releases the stream and DELETEs the LWS subscription; relay
registrations expire with the ID token, capped at 24 hours. Relay registration 403 closes
with `forbidden`. A configured relay without `getIdToken` can be inspected through `plan()`
but cannot connect; the subscription enters degraded retry state. The relay URL must be
an HTTPS origin, or loopback HTTP with the development opt-in at both storage and relay.

<!-- // AUTHORED-BY Codex GPT-6 -->
## Device webhook subscriptions

`createWebhookSubscriptions(accountFetch, clock?)` manages pod subscriptions without opening a
live stream. It lives here because discovery and Solid/LWS subscription protocols are notification
SDK responsibilities; it shares isolated discovery caches, LWS service selection and request bodies
with the live adapters. It has no native or relay-auth dependency. The application selects the
account fetch and topics, and retains labels, routes and retry metadata.

```ts
import { createWebhookSubscriptions } from '@jeswr/pod-notifications';

const subscriptions = createWebhookSubscriptions(accountPodFetch);
const topics = await subscriptions.subscribe({
  protocol: 'solid', storage: storageId, inbox: relayInbox,
  topics: [inboxContainer], requestedExpiresAt: Date.now() + 7 * 86_400_000, signal,
});
// Persist topics, including the actual expiresAt, channel and optional sender.
await subscriptions.remove({ protocol: 'solid', storage: storageId, topics, signal });
```

Solid creates one WebhookChannel2023 per topic; LWS batches topics into one WebhookSubscription.
The adapter pins discovery to the expected protocol/storage, scopes topics to the storage root,
restricts service and deletion URLs to the storage origin and advertised service path, refuses
redirects and cookies, caps responses at 64 KiB and setup/cleanup at ten seconds. Solid RDF uses direct
`@rdfjs/wrapper` vocabulary accessors and `n3.Writer`, with no handwritten model class; only the
bundled W3C notification context is allowed (`.../solid/notification/v1`, and the older
`.../solid/notifications-context/v1` name for compatibility). Server expiry and topic/inbox binding are validated,
comparing normalised URLs. Failed setup attempts roll back validated channels; if the pod does not confirm
that, `subscribe` rejects with `WebhookCleanupError`, whose `channels` may keep sending to the inbox until
they expire and whose `cause` is the first failure. Removal validates the entire batch before
DELETE, accepts 404/410, skips expired channels, and rejects failures so callers retain metadata
for retries. The caller owns renewal and bounded cleanup signals.
