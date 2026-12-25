<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Claude Fable 5.2 -->
<!-- AUTHORED-BY GPT-6.3-Astra (OpenAI Codex) -->
<!-- AUTHORED-BY Claude Opus 5.5 -->

# Notification relay

> **Experimental — AI-agent-generated.** Node 24 LWS webhooks → browser SSE (T-043) and
> encrypted mobile push (MOB-P2a, MOB-P2b).

What is implemented:

| Part | Scope | Source |
| --- | --- | --- |
| SSE relay (ADR-005) | `/register`, signed `/inbox/:id`, `/stream/:id` | `relay.ts`, `signatures.ts`, `auth.ts` |
| MOB-P2a | Solid-OIDC resource verification, route policies, installations, device proofs, registrations, activation | `push.ts`, `resource-auth.ts`, `device-proof.ts`, `push-validation.ts`, `push-state.ts` |
| MOB-P2b | secret inbox `POST /inbox/:id/:secret` with P6 delivery binding, RFC 8291 encryption, FCM and APNs transports, rate limits, retries and invalidation | `push-inbox.ts`, `push-crypto.ts`, `push-payload.ts`, `push-delivery.ts`, `fcm.ts`, `apns.ts`, `push-config.ts` |
| Shared state | `RelayStore`: `InMemoryRelayStore` (default) and `RedisRelayStore` | `store.ts`, `redis-store.ts`, `store-config.ts`, `redis-client.ts` |

Run a single instance on the AWS host behind TLS, or use the included Vercel Node function
entry (`api/index.ts`, rewrite configuration included). No runtime pod-package dependency.

```sh
pnpm --filter @jeswr/app-notification-relay... build
NODE_ENV=production \
RELAY_PUBLIC_URL=https://relay.example \
RELAY_MOBILE_CLIENT_ID=https://mobile.example/clientid.jsonld \
RELAY_ID_TOKEN_AUDIENCE=https://app.example/clientid.jsonld \
RELAY_TRUSTED_ISSUERS='[{"issuer":"https://issuer.example","jwksUri":"https://issuer.example/jwks"}]' \
RELAY_ALLOWED_ORIGINS=https://app.example \
pnpm --filter @jeswr/app-notification-relay start
```

`HOST`/`PORT` default to `127.0.0.1:3000`. Preserve the public Host header at the TLS proxy.
The configured origin determines the signed scheme/authority; forwarded headers are ignored.
Vercel uses Node 24 from `engines.node` and the included build command builds workspace
dependencies before the function; configure the same environment variables in the
project. Git deployments are disabled by repository convention; this lane deploys nothing.
The audience is the client audience of the existing session ID token, as explicitly trusted
by the relay operator. ID-token issuers and JWKS endpoints must be HTTPS. ID tokens require
valid asymmetric signatures, issuer, subject, audience, expiry and issued-at claims;
multiple audiences additionally require an accepted `azp`. Access tokens are rejected.

- `POST /register`, JSON `{ "storage": "https://storage.example/description" }`,
  `Authorization: Bearer <session ID token>` → `201 { id, inbox, streamToken }`.
  IDs are 128 random bits; stream capability tokens are 256 random bits. Registration
  expires with the ID token or after 24 hours, whichever comes first.
- `POST /inbox/:id` accepts signed LWS Notification envelopes only for the registered storage.
  Successful delivery/repeated delivery returns 202; invalid authentication returns 401.
- `GET /stream/:id?token=…` returns SSE. `Last-Event-ID` replays newer retained events;
  the first connection replays the current buffer, covering delivery before stream setup.
  Heartbeats run every 20 seconds. Streams end when their registration expires.

The verifier implements a strict single-signature profile of
[RFC 9421](https://www.rfc-editor.org/rfc/rfc9421.html) and sha-256
[Content-Digest](https://www.rfc-editor.org/rfc/rfc9530.html). It requires all six LWS covered
components, any order: `@method`, `@scheme`, `@authority`, `@path`, `content-type`,
`content-digest`. `created` is accepted inclusively within ±300 seconds; optional `expires`
is enforced. `keyid` must have a fragment and identify the registered storage document,
whose `id` and matching full/fragment `verificationMethod.id` are checked.
Descriptions cache for one hour. Public JWK verification methods support `ed25519`,
`ecdsa-p256-sha256`, `ecdsa-p384-sha384`, `rsa-pss-sha512`, and `rsa-v1_5-sha256`;
RSA keys require at least 2048 bits. Without `alg`, JWK algorithm metadata is used when present; otherwise key type selects
Ed25519, ECDSA or RSA-PSS. Conflicting algorithm metadata is rejected.
Other key representations, multiple signatures, extra covered components and digest
algorithms are rejected. JSON-LD contexts are never fetched.

Outbound requests use DNS-pinned public HTTPS, at most three revalidated redirects,
a 5-second deadline including body reads and a 256 KiB limit. The legacy storage
description verifier still refuses redirects. Bodies are limited to 1 MiB. Stream URLs are bearer credentials:
keep them out of access logs and analytics (including reverse-proxy/Vercel logs).
Browser origins require an explicit allowlist (`RELAY_ALLOWED_ORIGINS`, comma-separated).

The push API accepts Solid-OIDC access tokens as `Authorization: DPoP <token>` with
request-bound `DPoP: <proof>`. Issuer discovery, audience `solid`, WebID issuer endorsement,
proof signature/method/public URL/time/token hash/key binding and shared replay protection
are enforced. `RELAY_MOBILE_CLIENT_ID` must equal the token's `client_id`.
The generic resource verifier is `createResourceTokenVerifier` from
[`@jeswr/solid-api-auth`](../../packages/solid-api-auth/README.md); this app retains its
mobile-client and stored-sender route policies. Discovery, JWKS and WebID profiles cache for
ten minutes, with 1,000 entries and 1,000 in-flight loads per cache. Loads share work per URL
and abort after five seconds, including body reads; timeouts release their slots even if a
transport ignores abort. Unknown-key rejection retries the newest cached JWKS before applying
the one-minute forced-refresh cooldown. Concurrent refreshes share one fetch. Failed refreshes
retain the previous value and its original expiry. Cooldowns are bounded, expire before oldest
eviction, and preserve evicted live deadlines through a conservative overflow deadline;
URL churn cannot reset a live cooldown. Under saturation this can temporarily suppress new
forced refreshes. Replay storage remains the relay's shared atomic store.

- `POST /push/installations`: JSON `{ platform: "android" | "ios", pushToken,
  devicePublicKey, authSecret, deviceSigningKey }`, P2 token + device proof →
  `201 { installationId, activated: false, challengeSent }`.
- `PATCH /push/installations/:id`: a nonempty subset of the four token/key fields,
  P2 + proof by the **current** signing key → `200 { installationId, activated,
  challengeSent? }`. Changed tokens or keys increment `tokenVersion` and invalidate activation.
  An unchanged PATCH while inactive retries the challenge; at most three attempts/hour,
  including creation and changes. A failed sink send returns `challengeSent: false`.
- `POST /push/installations/:id/activate`: JSON `{ nonce }`, P2 + device proof → 204.
  Only the latest challenge nonce activates; successful activation consumes it.
- `PUT /push/registrations/:id`: JSON `{ installationId, webId, protocol: "solid" | "lws",
  storage, topics: [{ index, kind: "inbox" | "chat", topic, channel, sender?, expiresAt }] }`.
  Requires P2 for that exact `webId`, plus the destination installation's device proof on
  creation or a move. Refresh/change on the same installation needs P2 for its stored owner.
  Returns `201 { registrationId, inbox }` on creation, `200 { registrationId }` on refresh.
- `POST /push/registrations/:id/rotate-inbox`: P2 for the stored owner → `200 { inbox }`.
- `DELETE /push/registrations/:id`: P2 for its owner **or** the installation's device proof → 204.
- `DELETE /push/installations/:id`: device proof alone → 204; removes all its registrations.

Bodies are JSON only, strict UTF-8, at most 64 KiB; unknown fields are rejected. Cleanup
and rotation accept an empty body or `{}`. IDs are 1–128 ASCII letters/digits/underscore/hyphen;
installation IDs are generated as 128-bit hex. Push tokens are nonempty strings up to 4096
characters. The decryption key is a canonical base64url uncompressed P-256 point (65 bytes),
`authSecret` is canonical base64url (16 bytes), and `deviceSigningKey` is a public P-256 JWK
with exactly `kty`, `crv`, `x`, `y`. URL fields pass `safeUrl`; topic indices are distinct
integers from 0 through 15. Expiry timestamps are positive integer Unix **milliseconds**.
At most four registrations attach to an installation and sixteen topics to a registration.
Registration expiry is thirty days from the last PUT. A minute sweep and request-time checks
expire registrations; removal of the last registration deletes its installation atomically.

`Installation-Proof` is a compact JWS with protected header
`{ "alg": "ES256", "typ": "installation-proof+jwt" }` and payload
`{ "htm": "POST", "htu": "https://relay.example/push/installations", "iat": 1790000000,
"body_sha256": "<base64url SHA-256 of exact request bytes>", "jti": "<unique id>" }`.
These are the only permitted header/payload fields. `iat` is integer Unix seconds within
±60 seconds; `jti` is nonempty and at most 128 characters. Empty bodies hash zero bytes.
The URL is the configured public origin plus pathname; forwarded headers are ignored and
push query strings/fragments are refused. The signing key comes from the create body,
then from stored state. Device replay reservations are shared for 120 seconds plus 1 ms
(to cover the inclusive time boundary); reusing a proof is refused across relay instances.
A device proof authorizes attachment and cleanup; every creation, refresh or change also
requires P2. The two DELETE routes work after offline sign-out without a token.

### Push sink and delivery (MOB-P2b)

The relay hands every push to `pushSink: { send(installation, payload) }` in plaintext.
It sends `{ v: 1, id, kind: "challenge", registrationId: installationId, topicIndex: 0, nonce, sentAt }`
for activation, or
`{ v: 1, id, kind: "inbox" | "chat", registrationId, topicIndex, sentAt }` for an accepted
webhook (`kind` and `topicIndex` come from the stored topic, never from the webhook body).
Challenge nonces are random 128-bit values and only their hashes are stored. No activity push
is sent to an inactive installation. Without a sink, installation creation and challenge
retries return 503. If encryption or queue admission fails, the response reports
`challengeSent: false`. A new challenge supersedes pending retries for that installation.

The delivery sink (`createDeliverySink`) encrypts each payload to the installation's device key
with RFC 8291 (`aes128gcm`) and sends it through FCM HTTP v1 or token-authenticated APNs over
HTTP/2. The 24-hour lifetime includes queue time and retries. The sink applies per-registration
limits (10 a minute, 60 an hour, then coalescing to the latest activity per topic). It retries
429/5xx and network failures
with exponential backoff (at most six attempts, `Retry-After` as a minimum), drops permanent
payload errors, pauses a platform on provider auth errors, and reports dead tokens to
`invalidatePush`. Removal requires the current `tokenVersion` plus FCM `UNREGISTERED` on
400 or 404, or APNs 410 with a timestamp newer than the last token update.
Outcome logs hold ids, kinds and outcomes only.

`configuredRelay` builds that sink when provider variables are present; a partly configured
provider refuses startup:

- FCM: `RELAY_FCM_PROJECT_ID`, `RELAY_FCM_SERVICE_ACCOUNT` (the service-account JSON).
- APNs: `RELAY_APNS_KEY` (the `.p8` contents), `RELAY_APNS_KEY_ID`, `RELAY_APNS_TEAM_ID`,
  `RELAY_APNS_BUNDLE_ID`, and optionally `RELAY_APNS_SANDBOX=1`.

`POST /inbox/:id/:secret` is the push webhook endpoint (distinct from the SSE `/inbox/:id`).
Inbox URLs use random 256-bit secrets, returned only at creation or rotation; only SHA-256
hashes are stored and compared in constant time. The stored protocol selects the P6 rule:
a Solid delivery needs the secret plus, when the topic stores a `sender`, a Solid-OIDC token
for that WebID (`webhookSenderPolicy`, no mobile-client rule); an LWS delivery needs an
RFC 9421 signature whose `keyid` belongs to the stored storage. Signed deliveries are
deduplicated through the shared store. Keep inbox URLs out of access logs.

Three limits of that rule as it stands:

- **CSS 7.2.0 topics must be registered secret-only (no `sender`).** CSS names a `sender` in
  every WebhookChannel2023 subscription response, but the token it then sends is refused by the
  relay: its `iss` lacks the trailing slash that CSS's own discovery document reports, and its
  DPoP proof carries no `ath`. Both relay checks are correct (OIDC Discovery issuer equality,
  RFC 9449), so a topic that stores CSS's `sender` gets 401 on every delivery and no push
  arrives. The Suite app therefore leaves out a `sender` at CSS's address
  (`apps/suite/src/shell/push/subscriptions.ts`); such topics are accepted on the secret URL
  alone and the registration is marked `unauthenticated`. The e2e suite registers its CSS topics this way.
- **Secret-only Solid topics have no replay dedup, by design.** Nothing in such a delivery is
  authenticated, so there is nothing trustworthy to key a reservation on: each accepted POST
  becomes its own push with a fresh payload id. A pod or proxy that retries produces a
  duplicate notification. Anyone able to replay already holds the secret URL and could post
  new bodies anyway; the delivery sink's 10 a minute and 60 an hour limits bound the result.
- **Store outage.** If the shared store fails while a validly signed LWS delivery is being
  reserved, or during either push-state transaction, the inbox answers 503 and nothing is
  pushed, so the storage can retry. The replay key is reserved only after the delivery's
  transaction succeeds, so a failed transaction leaves nothing reserved and the retry is
  pushed. One case still drops a delivery: if the reply to the reservation itself is lost,
  Redis may already hold the key, and the retry is refused as a replay (fail closed, never a
  duplicate). Apart from that case, it never answers 202 for a delivery it dropped because
  of a store error. (Deliveries that fail verification are still answered 202 and dropped.)

### Running with fake sinks

No Firebase project or APNs key is needed locally. Either inject your own `pushSink` to see
plaintext payloads, or put fake provider transports behind the real delivery sink so
encryption, limits and retries still run (`test/fake-sinks.ts` records the wire messages;
`test/delivery-fixtures.ts` decrypts them):

```ts
import { configuredRelay } from "./src/config.js";
import { createRelayOutboundFetch } from "./src/outbound.js";
import { createDeliverySink } from "./src/push-delivery.js";
import { createFakeSinks } from "./test/fake-sinks.js";

const fake = createFakeSinks(); // fake.android / fake.ios collect encrypted messages
const sink = createDeliverySink({ ...fake, bundleId: "org.example.app" });
const relay = configuredRelay(
  { ...process.env, RELAY_PUBLIC_URL: "http://127.0.0.1:3000" },
  { pushSink: sink, outboundFetch: createRelayOutboundFetch({ allowLoopbackForTests: true }) },
);
sink.options.onInvalid = relay.invalidatePush;
```

Serve `relay.handler` with `node:http`. This path is for local harnesses only: the deployment
entries (`src/server.ts`, `api/index.ts`) call `productionRelay`, which refuses an injected
transport.

### Shared state: `RelayStore`

The async `RelayStore` holds what every relay instance must agree on: replay reservations
(`insertIfAbsent`: DPoP `jti` for five minutes, device proofs for 120 seconds plus 1 ms,
signed webhook deliveries until their signature expires) and push state (`transaction`: installations and registrations).
A transaction callback is synchronous and pure, runs on an isolated snapshot, may be rerun,
and rolls back by throwing. Activation, registration compare-and-set, the challenge budget
(`challengeAttempts`), `tokenVersion` checks and last-registration cleanup are all transactions.

- **`InMemoryRelayStore`** (default). Atomic within one process; holds at most 100,000 live
  reservations and fails closed beyond that. Relay objects in one process may share an
  instance. State is lost on restart and is not visible to other processes.
- **`RedisRelayStore`** for more than one relay process. A reservation is one
  `SET key 1 NX PX <ms>`. Push state is sharded: a hash of installations and a hash of
  registrations (one JSON record per id) and a hash of two collection versions, all under the
  hash tag `{push}` so they share a cluster slot. A transaction loads only what its callback
  touches: `get`, `has`, `set` or `delete` of an id loads that record (`HMGET`); `size`,
  iteration or `clear` loads both collections whole (`HMGET` of their versions, then `HGETALL`
  of each). The callback is rerun after each load, on fresh
  copies. The commit is one Lua script (`COMMIT_SCRIPT`) that Redis executes as one step: it
  checks that every record read is unchanged and that every collection read whole still has
  its version, then writes only the records that changed (`HSET`/`HDEL`) and bumps their
  collection's version. A writer that lost the race reruns on fresh reads, up to 32
  attempts, then fails with a contention error. A transaction that changes nothing returns
  without a commit if everything it read came from one command, and is validated by the same
  script otherwise. Transactions of one process queue locally, so only other processes cause
  retries. There is no get-then-set path. Every Redis error, unexpected reply or unreadable
  record rejects the operation; nothing falls back to memory. The callback's state object is
  frozen (replacing a map throws), and a returned map is loaded whole before it is copied out.
  Each command has the store's own deadline (5 s by default, `commandTimeoutMs` or
  `RELAY_REDIS_COMMAND_TIMEOUT_MS`, 1 to 60000): a command that has not settled by then
  rejects, so one hung connection cannot block the transactions queued behind it. (Earlier
  builds kept one snapshot under `relay:push-state`; that key is no longer read. Nothing was
  deployed on it.)

`RELAY_REDIS_URL=redis://…` or `rediss://…` selects the Redis store. Both shipped entry points
(`src/server.ts`, `pnpm start`, and `api/index.ts`, Vercel) pass `ioredisConnector()` from
`src/redis-client.ts` to `productionRelay`, so setting the variable is enough. The connector
(ioredis 5) takes host, port, user name, password and a numeric database from the URL field by
field; a query string or a non-numeric path is refused, so the URL cannot switch on other
client options. `rediss://` always means TLS with the platform CA store and host name
verification (an IP-literal host sends no SNI name and is verified against the IP). A command
waits for at most one reconnection before it rejects, and the store's deadline bounds it too;
commands in flight when a connection drops reject (503) rather than being resent. A `READONLY`
reply, which follows a failover that left the socket on a replica, makes the client reconnect
so that writes reach the new primary. Connection errors are logged once per outage as
`Relay Redis connection error (<code>)`, with only an all-capitals error code such as
`ECONNREFUSED`, and `Relay Redis connection restored` once it is back; the URL, the password
and the error text are never logged. `RELAY_REDIS_PREFIX` (1 to 64 of `A-Z a-z 0-9 : _ -`,
default `relay:`) separates deployments, for example staging and production, that share one
Redis database. Embedders may still pass their own connector to `productionRelay` (the store
needs one method, `RedisCommands.send(command)`).

Once `RELAY_REDIS_URL` is set the relay uses Redis or does not start: a malformed URL, a
malformed `RELAY_REDIS_COMMAND_TIMEOUT_MS`, a missing client, a client that cannot be
constructed, or an injected `store` alongside the variable all throw, and startup errors never
print the URL. `src/server.ts` awaits `checkStore()` before listening. An outage after startup
makes replay checks and push routes fail (401 or 503), never pass; a webhook delivery that
meets the outage is answered 503 so its sender retries. This includes a Solid delivery on a
topic with a stored `sender`: a failure of the sender token's DPoP replay reservation is
answered 503, not 401, and reserves nothing, so the retry is processed. The same holds for the
access-token DPoP check on push routes (the device-proof check still answers 401). Two
deployments sharing one Redis database must set different `RELAY_REDIS_PREFIX` values.

**A failed write may have been applied.** When the reply to a command is lost (the store's
deadline, a dropped connection), Redis may already have run it; the store reports failure and
does not guess. What that means for a client that then retries:

- A reservation (`SET NX`) stands, so the same proof or DPoP `jti` is refused as a replay. Sign
  a fresh proof and retry.
- `POST /push/installations` answers 503, but the installation may exist. Its id was never
  returned, so it cannot be activated or used; it counts against the per-WebID limit of 10
  until the pending-installation expiry (24 hours) removes it. Retrying creates a new one.
- `PUT /push/registrations/:id` answers 503, but the registration may exist. The retry then
  finds it and answers 200 without the inbox URL (which is only returned at creation): call
  `POST /push/registrations/:id/rotate-inbox` to obtain a usable one.
- Activation, deletion and rotation recheck current state inside the retried transaction and
  change nothing twice, but the retry's answer reflects the applied write: an activation that
  did commit is refused with 401 on retry (the installation is already active and its
  challenge is spent), and a repeated delete no longer finds its target. Read the resource
  state before treating such an answer as a failure.

Operating Redis for this store: use `maxmemory-policy noeviction` (an evicted reservation
reopens its replay window; an evicted record drops a registration or installation), prefer
`rediss://` with authentication because the records hold push tokens and device keys, and enable
persistence if registrations should survive a Redis restart. Expiry follows the Redis clock.
Replication is asynchronous: a failover can lose a reservation written just before it and
reopen that replay window, and can lose the latest commit.

**Capacity.** Measured on a busy 4-core machine (load average about 5; Redis 7.0 on the same
host over a Unix socket; the shipped ioredis connector) at the admission limit of 10,000 installations, each with one registration
of three topics: 16.7 MB of records (9.7 MB registrations, 7.0 MB installations).

| Path | Records moved | Wall time per operation |
| --- | --- | --- |
| Webhook delivery (two transactions, one registration and its installation) | 2 | about 0.4 to 0.7 ms |
| Push route transaction, or the minute sweep (expiry scans both collections) | all | about 150 to 190 ms, 130 to 175 ms of it CPU |

The webhook path no longer depends on the number of installations: it reads one registration
and one installation, treats an expired registration as absent and leaves its removal to the
sweep. The push routes (installation create, activate, refresh and delete; registration put,
rotate and delete) and the sweep still read both collections whole, because expiry, the
admission limits and the four-registrations-per-installation check scan them; each route runs
two to four such transactions. At 10,000 installations that is roughly 0.3 to 0.8 s of mostly
blocked event loop per push route call and 0.2 s per process per minute for the sweep, so the
admission cap of 10,000 is fine for webhook traffic but push-route churn at that size should
stay at a few calls a second per process. The cost of those paths grows linearly (about
15 to 19 µs per installation per transaction); 2,000 installations keep them under 40 ms.
The whole-snapshot layout this replaced measured about 93 ms of CPU per transaction at the
same size on every path, webhooks included.
The in-memory store clones the whole state per transaction, without the transfer.

## Testing

Run `pnpm --filter @jeswr/app-notification-relay test` for the fast suite.
CI runs two independent live checks on affected changes and full runs. Local
`pnpm run gate` and `pnpm run gate:full` omit both jobs. The unit suite can still
exercise Redis when installed. Before pushing relay changes, run both checks from
the workspace root.

```sh
pnpm --filter @jeswr/app-notification-relay run test:redis-live
pnpm --filter @jeswr/app-notification-relay run test:e2e
```

`typecheck` also checks `test/**` (`tsconfig.test.json`, no emit), though not yet the
`src/**/*.test.ts` files.

- `test` runs `test:unit`: everything under `src/**/*.test.ts`, with 100% coverage enforced,
  then `test:redis-routes`, which reruns the push route, inbox, device-proof and validation
  suites with `RELAY_TEST_STORE=redis` so every route callback runs on the sharded store over
  the fake Redis.
- `test:redis-live` requires `redis-server` on `PATH` and permission to open a temporary
  Unix socket. A missing executable fails the run. CI also checks that the live contract
  actually ran and that no case was skipped.
- `test:e2e`: `test/e2e/push-e2e.test.ts`, the host stage of the push end-to-end test. It
  starts a real Community Solid Server 7.2.0 in process (a devDependency of this app) behind
  a loopback HTTPS front, signs in through the real authorization-code flow as the mobile
  Client ID Document, and drives the relay's Node entry with the test-only loopback
  transport and fake FCM/APNs transports behind the real delivery sink: installation,
  activation, registration, a pod write, the pod's webhook, and the encrypted push opened by
  an independently written RFC 8291 receiver. It needs the `openssl` command on `PATH` (for a
  throwaway loopback certificate) and Node.js 24.5 or newer (`tls.setDefaultCACertificates`),
  and says so if either is missing. No coverage is collected. CSS topics are registered
  without `sender` (see the limits under the push webhook endpoint), and the device stage
  (emulator, native decryptors) is not part of it.

The integration test drives a memory LWS change through a signed webhook,
a local HTTP listener and Node's native EventSource into a normalized ChangeEvent.
`test/store-contract.ts` is one `RelayStore` contract run against the in-memory store, against
two `RedisRelayStore` instances over an in-process fake Redis (`test/fake-redis.ts`), and,
when a `redis-server` binary is on `PATH`, against two connections to a real throwaway Redis,
once with the test RESP client and once through the shipped ioredis connector
(`src/redis-live.test.ts`, optional only during `test:unit`).
