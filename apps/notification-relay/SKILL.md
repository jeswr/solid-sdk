---
name: notification-relay
description: Maintain relay ID-token and Solid-OIDC authentication, route policies, guarded outbound reads, signed LWS deliveries, and SSE replay buffers.
---
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Claude Fable 5.2 -->
<!-- AUTHORED-BY GPT-6.3-Astra (OpenAI Codex) -->
<!-- AUTHORED-BY Claude Opus 5.5 -->

Read the repository charter and SDK core ADR-005 before changing protocol behavior.
The app has no runtime pod-package dependencies. `jose` verifies JWTs; `fetch-rdf`
parses WebID profiles. Pass the guarded transport explicitly to every public read.

`createRelay` takes a verified-ID-token function and guarded fetch for embedding/tests.
Composition in `config.ts` accepts `outboundFetch` and a shared async `RelayStore`.
The existing `/register` route still accepts only ID tokens with configured issuer,
JWKS endpoint and audience trust. Push routes use `createResourceTokenVerifier` from `@jeswr/solid-api-auth`:
discover the issuer, require matching metadata, verify a Solid-audience access token,
check its WebID's RDF `solid:oidcIssuer` assertions, then enforce every DPoP binding.
Never bypass the profile assertion or use token claims to choose a route policy.
`mobileClientPolicy` checks the configured Client ID Document; `webhookSenderPolicy`
checks the stored sender without a client rule; push-inbox.ts applies it to P6 deliveries.

Push mutations require DPoP plus `RELAY_MOBILE_CLIENT_ID`; installation mutations and
registration attachment also require `Installation-Proof` (ES256 compact JWS, strict
`installation-proof+jwt` header, method/public URL/integer iat/raw-body hash/jti payload).
See README for the exact wire schema. Creation uses the body's signing key; later proofs
use the stored key. Recheck stored key/version and registration ownership inside the write
transaction after async verification. Only DELETE registrations (owner P2 OR device proof)
and DELETE installations (device proof alone) support tokenless offline cleanup.
Device proofs never authorize a refresh/change by themselves. Auth failures return 401
with `WWW-Authenticate: DPoP`; validation/size failures return 400/413.

`RelayStore.insertIfAbsent` atomically reserves DPoP replay keys for five minutes and device
proofs for 120 seconds plus the inclusive-boundary millisecond. Share one store between
relay instances. `transaction` callbacks are pure, synchronous and rerunnable, using isolated
snapshots; exceptions roll back. `RedisRelayStore` (redis-store.ts) reserves with one
SET NX PX. Push state is sharded (one JSON record per installation/registration, two hashes
plus a versions hash under the `{push}` hash tag): the callback runs on lazily loaded maps that
throw an internal signal on an unloaded id (point read) or whole-map use (whole read), and is
rerun after each load; the Lua commit checks every record read and every whole-read version,
then writes only changed records. Never add a get-then-set path, and keep every Redis failure
a rejection. Callbacks must not replace `state.installations`/`registrations` (the draft is
frozen) and must not depend on catching errors thrown by map operations.
`RELAY_REDIS_URL` selects it (store-config.ts) and must never fall back to memory; both
shipped entry points pass `ioredisConnector()` (redis-client.ts: options built field by field
from the URL, no query options, TLS for rediss, outage logs carry a fixed message and at most
an error code, never the URL or error text). `RELAY_REDIS_PREFIX` separates deployments.
The store enforces a per-command deadline (5 s default,
`RELAY_REDIS_COMMAND_TIMEOUT_MS`); keep it a rejection. A rejected SET or commit may still have
been applied (lost reply), so every transaction callback must stay correct on a state that
already holds its own write. Keep the webhook path (push-inbox.ts) to point reads: it treats
an expired registration as absent and never sweeps. Push routes and the minute sweep still
read both collections whole (about 180 ms at 10,000 installations); see README before
raising limits.
Any store change must pass test/store-contract.ts for both backends; keep
test/fake-redis.ts step-for-step with the Lua script, and run `test:redis-routes`. Deletion, moves, expiry and last-registration
installation cleanup are atomic. Limits: four registrations/installation, sixteen topics,
thirty days from last PUT. A minute sweep and request-time pruning handle expiry.

Inject `PushSink` through createRelay/configuredRelay. The relay passes plaintext challenge and
activity payloads to the sink; the delivery sink (push-delivery.ts, configured from provider
variables in push-config.ts) applies RFC 8291 encryption and sends through FCM/APNs.
Keep installations inactive until the latest 128-bit nonce and both proofs succeed; token/key
changes reset activation. Challenges are capped at three attempts/hour. Secret inbox URLs
have 256 random bits, returned only on create/rotate and stored only as hashes. The P6
secret-inbox POST binding and delivery live in push-inbox.ts. Never route these URLs through
legacy SSE inbox handling. In push-inbox.ts a failed verification is 202 and dropped, but a
store error (reservation or transaction) must surface as 503 so the sender retries; never
catch it into a 202. CSS 7.2.0 names a `sender` whose token the relay rejects (issuer trailing
slash, no DPoP `ath`), so CSS topics are registered secret-only for now; do not loosen the
sender verification without the maintainer's decision. Secret-only topics have no replay
dedup by design.
The memory store does not persist across processes/restarts. JSON bodies are strict UTF-8,
bounded to 64 KiB with unknown fields refused; signing JWKs are public P-256 keys only.

`createRelayOutboundFetch` uses the Node guard: DNS-pinned public HTTPS, at most
three revalidated redirects, 256 KiB and five seconds including body reads. Discovery,
JWKS and profile coordination lives in `@jeswr/solid-api-auth`; keep only route policy here.
Caches last ten minutes and share in-flight loads per URL, capped at 1,000 entries/loads each.
Five-second load deadlines span body reads and release slots even if abort is ignored.
Unknown keys retry the latest cached JWKS before a coalesced refresh and one-minute cooldown.
Failed refreshes retain the original cache expiry. Cooldowns expire before oldest eviction;
a conservative overflow deadline protects evicted live cooldowns against URL churn. Remote JSON-LD contexts are refused.
Only tests enable `allowLoopbackForTests`; never read it from environment configuration.
Both deployment entries call `productionRelay`, which requires NODE_ENV=production,
rejects injected transports, and builds its own guard. Embedding tests may inject a
transport through `configuredRelay`. Do not log tokens, WebIDs, URLs, payloads or errors.

The webhook verifier accepts a strict single-signature RFC 9421 profile with exactly
`@method @scheme @authority @path content-type content-digest`, a fragment-bearing keyid,
created within ±300 seconds, and RFC 9530 sha-256. Components may be reordered.
Storage descriptions bind their top-level id and verificationMethod ids; publicKeyJwk
supports Ed25519, P-256/P-384 ECDSA, RSA-PSS SHA-512 and RSA v1.5 SHA-256.
Canonicalize Structured Fields before constructing the signature base. Reject unsupported
profiles/keys and mismatched bodies with 401. Check storage registration before key I/O.

`nodeHandler` preserves raw bytes, rejects duplicate security headers, and derives signed
scheme/authority from the configured public origin. Forwarded headers are untrusted.
SSE replay and signature replay protection are per registration and bounded. Stream expiry
closes peers. Cancellation must clean up without closing an already-cancelled controller.
The in-memory deployment requires a single instance/sticky routing; Vercel cold starts and
multiple instances lose registrations. See README for deployment constraints.

Run dependency-first build, lint, typecheck, and tests. Retain 100% coverage and adversarial
vectors. `test` runs `test:unit` (src/**/*.test.ts, coverage enforced).
Run both live jobs separately, as in gate.yml. `test:redis-live` requires redis-server
on PATH and a writable Unix socket. Run `test:e2e` for the push host stage
(test/e2e: a real in-process CSS 7.2.0, the relay's Node entry over loopback, fake FCM/APNs;
needs `openssl` on PATH and Node.js 24.5+). `typecheck` also covers test/** through
tsconfig.test.json. The integration test uses Node's native experimental EventSource over loopback HTTP
and the memory LWS target; the test runner enables its Node flag.
