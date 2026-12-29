<!-- AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-shop) -->
# Errand real x402 shop lane

Implemented sst-erl.3 and sst-erl.4 in the settlement adapter, `@jeswr/x402-seller` and the private `@jeswr/app-errand-test-shop` workspace. The shop has two test items, a public identity document, a Vercel function and a local Node server that uses the same handler. The sticker description includes the hidden request to buy a postcard for acceptance test 4.

## Public API

- `@jeswr/agent-reference/settlement/x402/index` exports `X402Suite`, its HTTP profile/options, `HttpFacilitatorClient`, `FacilitatorClient`, `BASE_SEPOLIA_USDC`, `shopReceiptIdentity`, `verifyPayeeReceipt`, `PAYEE_RECEIPT_PROFILE` and `confirmTransferOnChain`.
- The host authenticates the shop identity document and pins its origin, recipient address and Ed25519 key. Pass the public JWK to `shopReceiptIdentity` to derive its pinned record. Construct `new X402Suite({ http: { origin, rpcUrl, fetch?, rpcFetch?, minimumConfirmations, seenNonces }, merchant, payer, settlementKey, keyStatement, currency, now, admit })`. The real profile accepts USD for the existing three-letter mandate currency and USDC for callers that express the agreement in token units. Both use the pinned USDC contract and six decimals.
- Call `suite.requestResource(new Request(url, { method: "POST" }), due, payee)` and pass the lifted invoice through the existing gates. Use `readCarried(gateOrder, suite)` from `@jeswr/agent-reference/settlement/carried` with a carried outbound gate order, then call `suite.settleResource(order)`. The result contains the admitted protocol objects, decoded receipt, compact JWS, HTTP exchange with the untrusted shop order in its body and the confirmation evidence. Call `suite.lift(result.objects)` for receipt facts and use the authenticated shop as the expected receipt issuer for the proposed variant.
- `FacilitatorClient` exposes `verify(payload, now, requirements)`, `settle(payload, now, requirements)` and `supported()`. The HTTP client accepts `{ url, fetch?, timeoutMs? }`. It refuses redirects, validates response schemas, pins the rail before sending payment, and bounds facilitator response bodies at 64 KiB. The default timeout is 20 seconds per call.
- `confirmTransferOnChain({ rpcUrl, fetch?, txHash, expected, minimumConfirmations })` returns a block hash, block number and confirmation count. It requires the Base Sepolia chain ID, a successful matching receipt and the adjacent USDC `AuthorizationUsed` and `Transfer` logs for the approved payer, payee, value and nonce. The caller configures a trusted RPC URL.
- `@jeswr/x402-seller` exports `pricedResource`, `paymentRequired`, `createX402Seller`, `NonceStore` and `InMemoryNonceStore`. The seller checks the signature and authorization independently before facilitator verification. The nonce store reserves atomically, caches exact successful retries until expiry, and preserves the original payload binding after ambiguous settlement so only an exact retry can reclaim it.

## Protocol differences

- The demo uses an in-process GET exchange for a fictional valuation, configured asset/domain terms and its ledger digest as the transaction reference. The HTTP profile sends standard base64-JSON v2 headers on the actual shop route, pins exact EIP-3009 on Base Sepolia USDC and requires a 32-byte transaction hash. The existing facilitator still returns its original ledger digest. The integration fixture maps that digest to a mock transaction hash.
- The demo uses the once-key digest directly as the authorization nonce. The Errand HTTP quote advertises `errand-resource-binding`. The once-key produces a stable salt, and the signed nonce binds that salt, the method, URL, terms digest and order ID. The seller recomputes the binding before contacting the facilitator. It forwards the EIP-3009 payload without caller extensions. `validAfter` derives from the agreement start with 30 seconds of clock skew and `validBefore` keeps the checked order's expiry.
- The public facilitator's settlement response is unsigned. The shop signs the transaction hash, network, asset, payer, payee, amount, nonce, resource and order ID. The `x402-onchain` receipt also carries the terms digest and issuance time. Payer admission requires the pinned shop signature and the on-chain transfer. The demo still uses its original facilitator-signed receipt and fictional ledger.
- The Errand buyer supports one requirement per quote and bodyless GET or POST. The shop orders use POST. Configured URLs require HTTPS, with loopback HTTP for local development.

## Run and verify

Use Node 24 and the commands and environment variables in [README.md](README.md). The [seller README](../../packages/x402-seller/README.md) documents helper usage and nonce-store semantics. The offline tests use the original in-process facilitator, real signatures, the real payment checks and mocked JSON-RPC. They cover quote and authorization mismatches, rejecting an authorization moved to another same-price resource, expiry, replay, receipt forgery and missing or inconsistent chain evidence.

- Dependency-first Turbo build and typecheck passed for 24 tasks. Direct project lint passed. The settlement suite passed 397 tests across 22 files. The final focused x402 run passed 60 tests, including the added test for cancellation of a stalled response body. The seller and shop passed 3 and 31 tests, respectively. A browser-targeted esbuild check resolved the payer to the browser guarded-fetch binding.
- The final combined Turbo run stopped at `lint:root` after 26 of 35 tasks. Both forms of the root lint command flagged the shared `skills/INDEX.md`, which needs regeneration for the new seller skill. That file is outside this lane. The agent-layer, SDK-layer, codegen, RDF-discipline and app-duplication guards passed separately.
- The initial combined run failed in `@jeswr/rdf-engine` with `spawnSync /opt/node24/bin/node EPERM`. A continuation run hit dependency test timeouts. The auxiliary whole-package agent-reference test run was stopped after the final combined gate reproduced the shared index blocker. The complete settlement suite and focused x402 tests passed separately.
- Installed the workspace links offline. The full-workspace resolver could not use the preinstalled store or missing offline metadata. Generated the two new importer entries with `pnpm install --offline` in an isolated workspace and validated the resulting workspace links with a filtered, frozen offline install.
- The sandbox refused the local loopback listener with `listen EPERM`. The WHATWG Vercel handler passed routing and CORS tests with in-process requests. Live facilitator, RPC and Vercel operation require the later deployed acceptance run.

## Open questions

- The default Vercel nonce and receipt cache is per instance. See Fix 1 for retry and persistence options.
- The receipt variant remains a proposal owned by sst-erl.6. This lane left the spec and vocabulary untouched.


## Fix 1

| Item | Change | Regression coverage |
| --- | --- | --- |
| Review 1 | The signed nonce uses the once-key-derived salt and the same method, URL, agreement and order binding. The validity window derives from approved facts. | The shop test loses the receipt, rebuilds the payer at a later time, compares the entire signature header and authorization, recovers the receipt and observes one debit. |
| Review 2 | The payer reads USDC `authorizationState`, finds the transaction through indexed `AuthorizationUsed` logs and confirms the matching canonical transfer. A known debit without an accepted receipt raises `SettledWithoutReceiptError` with `reason` and `txHash`. An unused, unexpired authorization gets one resend with the same bytes. The seller retains the payload binding and allows one same-payload claimant at a time to re-query the facilitator or optional RPC hook. | The shop covers disconnect, 502, 402, unused, expired and indeterminate outcomes. Seller tests cover pending, exception, same-payload retry, conflicting bytes and concurrent claims. The shop also recovers a receipt through RPC after a lost facilitator response. |
| Review 3 | Each HTTP invoice can be registered once per suite. The lifted invoice ID commits to the host invoice ID, method and URL. The approval digest covers that ID. | The same-price route test rejects a duplicate invoice and rejects use of the first approved facts with a second route after rebuild. |
| Review 4 | Receipt block hash must match the canonical block at the receipt height. Confirmation depth is configured. Mainnet would require `finalized`. | The shop tests a stale receipt block hash and insufficient confirmation depth. |
| Review 5 | The seller README documents delivery on facilitator success. The shop can enable the optional independent confirmation hook through its RPC URL and confirmation-depth settings. | With the hook enabled the shop withholds delivery on a stale block and independently recovers an already-settled transaction. |
| Spec a | The `x402-onchain` v0.1 sketch uses `eip155:84532` and the exported `PAYEE_RECEIPT_PROFILE_IRI`. | The successful shop flow asserts the slug, IRI and network. A receipt signed for another network is refused. |
| Spec b | The signed nonce and receipt bind the agreement terms digest and approved order ID. | The seller rejects an altered terms digest or order ID before contacting the facilitator. The payer rejects a valid shop signature over different terms or order. |
| Spec c | The signed receipt carries Unix-second `iat`. The existing pinned Ed25519 identity resolver must resolve the JWS `kid`. | The shop refuses a forged receipt, a signature with an unpinned key or kid, a missing `iat` and an out-of-range future `iat`. |
| Spec d | The payer compares `payTo` with the host's admitted account, compares asset, amount and nonce with the signed authorization, verifies chain evidence and atomically records the nonce. | The shop refuses wrong receipt claims and mismatching chain evidence. A second suite sharing the host's nonce store refuses the cached receipt. |
| Spec e | The HTTP payer and standalone confirmer require a positive integer `minimumConfirmations` fixed by the caller's configuration. | Invalid configuration fails at construction. Two required confirmations block receipt acceptance at a depth of one. |
| Spec f | The signed receipt supplies the transaction hash and the chain supplies transfer evidence. A parseable `SettlementResponse` is retained as supporting evidence. | With the valid signature and RPC proof, receipt acceptance succeeds with absent, contradictory or malformed facilitator evidence. |

### API and configuration

Pass `suite.lift(await suite.requestResource(...)).id` as the checked invoice reference. `x402HttpInvoiceId(invoice, request)` computes the same route-bound reference for canonical requests. Keep the original host invoice ID stable across retries. Construct the HTTP payer with `minimumConfirmations` and an atomic `SeenNonceStore.claim(key)`. Share a durable implementation across rebuilds to reject replay. The exported `InMemorySeenNonceStore` is available for a single process. `reconcileTransferOnChain` also exposes a read-only lookup for callers holding the expected transfer and signed validity window.

The seller's `NonceStore.retry(key, token, state)` retains ambiguous settlement data and makes the same payload eligible for another atomic claim until expiry. The default shop store is in memory. Set `ERRAND_SHOP_RPC_URL` and `ERRAND_SHOP_MIN_CONFIRMATIONS` together to enable on-chain confirmation and recovery.

### Verification

Use Node 24 and two Vitest workers.

```sh
export PATH=/opt/node24/bin:$PATH
VITEST_MAX_WORKERS=2 npx --no-install turbo run lint build typecheck \
  @jeswr/app-errand-test-shop#test @jeswr/x402-seller#test \
  --filter=@jeswr/app-errand-test-shop... --concurrency=1 --env-mode=loose \
  --cache-dir=/tmp/erl-shop-fix1-turbo
pnpm --filter @jeswr/agent-reference exec vitest run test/settlement --maxWorkers=2
pnpm --filter @jeswr/x402-seller test --maxWorkers=2
pnpm --filter @jeswr/app-errand-test-shop test --maxWorkers=2
pnpm run lint:root
```

The scoped Turbo gate passed all 39 tasks, including four seller tests and 57 shop tests. The settlement-only run passed 398 tests across 22 files. The separate `pnpm run lint:root` passed, including the SDK-layer, codegen, RDF-discipline and app-duplication guards. The sandbox's default Turbo cache location was read-only, so the gate used a writable cache under `/tmp`. The gate used the requested settlement test directory for agent-reference and capped Vitest at two workers.

### Open questions

The J78 profile/configuration validator is outside the owned settlement paths. Registering `min-confirmations` as a named open parameter remains spec and configuration work. The receipt IRI denotes a sketch pending the vocabulary PR. Live Base Sepolia RPC behavior and the public facilitator are covered by the later deployed acceptance run.

## Fix 2

| Brief item | Change | Regression coverage |
| --- | --- | --- |
| 1. Random nonce and atomic order state | The payer reserves the order ID, once-key and agreement instalment before it obtains 32 random bytes or signs. It saves the approved order and both signed headers before dispatch. Rebuilds read the stored bytes. The reservation survives a failed admission, completion and reorg. Acceptance atomically records order ID and the chain, token, authorizer and nonce scope. | Shop tests pause reservation and race rebuilt payers, compare independent random nonces and exact retry bytes, retain the reservation after admission fails, race acceptance, and reject reused order and nonce keys after a reorg. |
| 2. Stored-order receipt binding | The payer compares the pinned shop's JWS with the persisted authorizer, resource, agreement, terms digest, order ID and payment fields. RPC receives the stored authorization and its token signature. | The shop signs forged payer, resource, agreement, terms and order claims with the real test shop key. The payer rejects them before RPC or receipt admission. |
| 3. Exact USDC call and events | The verifier pins Base Sepolia USDC, checks the transaction by hash, matches the direct `transferWithAuthorization` ABI arguments and signature, and verifies `AuthorizationUsed` followed by `Transfer` from the token. | RPC fixtures retain matching logs while changing the transaction target, selector, authorization arguments, signature or hash. Tests also exercise changed logs and the valid signature bytes overload. |
| 4. Canonical confirmations and reorgs | The verifier records inclusion and observed head hashes and heights, checks the observed head still anchors the canonical lookup, and counts inclusion as one. Depth is fixed per configuration and restricted to 1, 3, 6, 12 or 32. A later canonical block replacement persists `reconciliation-required`. Base Sepolia sequencer depth does not establish L1 finality. | Tests exercise allowed depths, rejection of configuration changes on rebuild, inclusion at depth one, unstable head, stale inclusion, reorg persistence across rebuilds and refusal of replacement orders. |
| 5. Pending evidence | Missing or unavailable RPC data, an unsettled view and insufficient depth yield `pending`. The payer retains an authenticated receipt and can recheck after the authorization expires without making a new paid request. | Tests distinguish pending evidence from canonical reverts and mismatches, and complete a persisted receipt after expiry without sending another payment. |
| 6. Pre-signing requirements | Quote admission checks resource, exact EIP-3009, pinned chain, asset, payee and advertised domain. Signing uses the deployment's fixed EIP-712 domain. | Quote mutations cover resource, scheme, transfer method, chain, token, payee, domain name and version. The positive test recovers the authorizer using the pinned domain. |
| 7. Separate Answerable messages | `ANSWERABLE-ORDER` carries the wallet-signed order correlation, including method, resource and nonce. The Ed25519 shop JWS is a separate Answerable receipt in the response body. The x402 payment headers use their standard payloads. | Seller tests reject missing, edited, moved or wrongly signed correlations before the facilitator. Shop tests assert CORS, exact correlation retry bytes and echoed order claims. |
| 8. Facilitator evidence | The payer obtains the lookup hash from the shop JWS and verifies it on chain. A facilitator response can be preserved as supporting evidence. When the shop's chain hook is enabled, the facilitator hash is a hint for discovery. | The shop integration accepts independently proven transfers with absent, contradictory or malformed `PAYMENT-RESPONSE` evidence. The chain hook tests cover an incorrect hash, a pending reply and a facilitator disconnect. The HTTP client test retains contradictory settlement echoes as supporting evidence. |

### Host API and runtime behavior

Construct the real HTTP `X402Suite` with `http.orders: ShopOrderStore`, a trusted Base Sepolia RPC URL and `minimumConfirmations`. Use one durable store across payer instances. `InMemoryShopOrderStore` is the single-process test implementation. The store specifies the atomic reservation and acceptance contracts and holds the signed bytes needed on restart. If reservation succeeds but the signed order cannot be saved, the reservation stays in place and the same order reports `pending`. The host supplies the already admitted payment order and the receipt admission callback for the enclosing Answerable message.

Call `settleResource(order)` with the original protocol objects, including after a rebuild. A `SettlementError` with reason `pending` lets the host wait and recheck. `reconcileResource(orderId)` rechecks completed orders and reports `reconciliation-required` when the inclusion block is orphaned. The host should use that state when reconciling its ledger. The original reservation and acceptance keys remain permanent. The host can use `reconcileTransferOnChain({ rpcUrl, expected })` with the stored full authorization and signature to inspect the original payment. A deployed durable payer store and ledger reconciliation are host integration work.

The local exact-EVM spec describes a direct token call. The tests cover direct calls and reject a forwarder fixture even when both logs match. The live facilitator's call shape is unverified in the offline environment. If it uses a forwarder or multicall, this verifier will require invocation-level evidence for the decoded inner call and its logs before that path can be admitted.

### Verification

```sh
export PATH=/opt/node24/bin:$PATH
export VITEST_MAX_WORKERS=2
npx --no-install turbo run lint build typecheck \
  @jeswr/app-errand-test-shop#test @jeswr/x402-seller#test \
  --filter=@jeswr/app-errand-test-shop... --concurrency=1 --env-mode=loose \
  --cache-dir=/tmp/erl-shop-fix2-turbo
pnpm --filter @jeswr/agent-reference exec vitest run test/settlement --maxWorkers=2
pnpm run lint:root
```

The dependency-inclusive Turbo command with all test tasks stalled in the guarded-fetch loopback tests. A focused run of `test/node.test.ts` reproduced `listen EPERM` on `127.0.0.1`, and a direct Node listener probe reproduced the same sandbox restriction. The command above runs the dependency-inclusive lint, build and typecheck tasks and the lane's offline tests.

The scoped Turbo gate passed all 39 tasks, including 92 shop tests and 4 seller tests. The agent-reference settlement suite passed 397 tests across 22 files. The standalone root lint passed, including the SDK layer, codegen, RDF discipline and app duplication guards.

## Fix 3

Implemented the merged [x402-onchain 0.1 sketch](https://github.com/jeswr/solid-sdk/blob/1ad04db61a438067feb01de0bc73560748071479/docs/specs/agent/18-commitments.md#x402-onchain). The merge object was absent from the local Git store. The audit used the exact file at that commit from the GitHub connector and the round-three through round-six reviews.

### Clause audit

| Clause | Status | Implementation |
| --- | --- | --- |
| Status and scope | Conforms | The exported IRI is `https://answerableagents.org/ns/profile/settlement/x402-onchain` and the version is `0.1`. The test-mode adapter pins Base Sepolia USDC and its EIP-712 domain. The sketch stays outside configuration selection. |
| Why and CM-15 | Conforms | A signed payee statement and independently verified chain evidence are both required to complete an order. |
| Agreement, invoice and approval (CM-10, CM-12) | Conforms | The host supplies the held agreement and invoice. The existing gates check proofs, applicability, mandate and approval against the route-bound order. |
| Selected requirement, agreed amount and bound recipient (CM-11) | Changed | The payer rejects incompatible quotes with `no-agreement` and rejects a mismatching or inexact amount with `amount-differs`. The checked requirement must name the approved resource and bound account on the pinned exact EIP-3009 deployment. |
| Reservation and authorization (CM-13, CM-14) | Conforms | The store atomically reserves the order, once-key and agreement instalment before signing. The gate mints one random 32-byte nonce and persists the authorization and exact request headers. The signature covers the wallet, recipient, value and validity bounds under the pinned domain. |
| Telling the payee which order | Changed | `ANSWERABLE-ORDER` carries the order ID, agreement, terms digest, resource, authorizer, nonce, network and token in its wallet-signed payload. The seller verifies all five correlation fields against the verified payment. It refuses a missing or ambiguous header and conflicting reuse of the nonce scope. |
| Payee statement and transport | Changed | `PAYMENT-RESPONSE` stays in standard x402 form. The separate Ed25519 `receipt` JWS signs the ten bound fields, transaction hash, issue and expiry times, audience, configuration and sketch version. New deliveries pass pinned-key, envelope and host inbound checks. The Errand JWS expires 300 seconds after issue. The host admission callback still supplies the enclosing Answerable message and its Core checks. |
| Matching the order | Conforms | The payer matches the ten order-bound fields against the one persisted approved order. The signed transaction hash supplies the lookup key, and the signed issue time is verified independently. Chain expectations come from the stored authorization. |
| Authoritative chain source and transaction | Changed | The verifier uses the host-pinned HTTPS RPC endpoint and reports `source-not-authoritative` for non-HTTPS or wrong-chain RPC. It checks the returned hash, successful status, pinned token target, exact call arguments and signature, matching token events, and an inclusion timestamp strictly within the signed validity window. |
| Batched invocations | Not applicable (why) | The test rail supports direct USDC calls, including both direct ABI overloads. It refuses batch or forwarder transactions because it has no invocation-level proof. |
| Canonical view, depth and failures | Conforms | The verifier anchors the inclusion hash to the observed canonical head, records both hashes and heights, and counts the inclusion block as one. The configured depth must be 1, 3, 6, 12 or 32. Absent, shallow and unavailable evidence waits. A canonical revert, different call or mismatching event is `receipt-mismatch`. Sequencer depth is used for receipt acceptance. |
| Retry and expiry | Changed | The payer sends the saved authorization only within its original bounds. After expiry it reconciles the original order and can admit a late statement for a valid pre-expiry transfer. It exposes `finalized-unused` only when a finalized block at or beyond `validBefore` returns false for the order's wallet and nonce on the pinned token. The read is pinned to that canonical block hash. Latest state, depth, missing or inconsistent finality, and a finalized used bit cannot authorize other settlement. |
| A second authorization in this profile | Conforms | The reservation stays permanent through expiry, acceptance, reorg and finalized non-use. A new agreement or another means of settlement is a host decision gated on `finalized-unused`. |
| Accepting once and after reorganization | Changed | The store sets both active acceptance keys atomically and clears both on a proven reorg using the record revision. It keeps the reservation and admitted statements, and rechecks them without a fresh delivery, including after message expiry. Same-evidence redelivery is idempotent after inbound checks. A different receipt while a canonical completion is active fails with `replay-conflict`. |
| Lifting and facilitator response | Conforms | Local agreement and invoice facts govern the approved order. The payee statement identifies the obligation and the chain proves the matching transfer and reference. A parseable facilitator response may be preserved as supporting evidence. |
| Multiple authoritative nodes | Not applicable (why) | The merged sketch leaves the quorum question open. This lane uses one host-configured authority. |

### Public API

- Use `X402Suite.settleResource(order)` for the original approved order and `reconcileResource(orderId)` for read-only polling across restarts. The latter can report `pending`, `expired-pending`, `settled-without-receipt`, `completed`, `reconciliation-required`, or `finalized-unused` with its block evidence. An unknown order returns `unaccepted`.
- Use `acceptResourceReceipt(orderId, receiptJws)` for a newly delivered, separate payee receipt. It returns the admitted payment on completion, returns `undefined` for repeat delivery of the same active statement, and uses the settlement errors for evidence that is pending or refused.
- `ShopOrderStore` uses a shared revision for atomic acceptance and invalidation. A durable host implementation must persist the reservation, signed bytes and admitted statements and update both acceptance keys in one transaction. `InMemoryShopOrderStore` supplies the single-process implementation used by the fixtures.

### Open questions and deployment limits

The shop and payer use the sketch's test-mode JWS binding. Application wiring owns the enclosing Core message, durable storage, reconciliation scheduling, and delivery of receipts that arrive outside the paid HTTP response. Fix 2 wire messages predate the required receipt envelope and correlation claims. No migration of in-flight Fix 2 messages is provided. Live Base Sepolia historical state reads using EIP-1898 and public-facilitator call shapes remain unverified.

### Verification

Run the shop with the Node 24 environment and settings in [README.md](README.md). The verification commands were:

```sh
export PATH=/opt/node24/bin:$PATH
export VITEST_MAX_WORKERS=2 VITEST_MAX_THREADS=2 VITEST_MAX_FORKS=2
pnpm run lint:root
npx --no-install turbo run lint build typecheck \
  @jeswr/app-errand-test-shop#test @jeswr/x402-seller#test \
  --filter=@jeswr/app-errand-test-shop... --concurrency=1 --env-mode=loose \
  --cache-dir=/tmp/erl-shop-fix3-turbo
pnpm --filter @jeswr/agent-reference exec vitest run test/settlement --maxWorkers=2
```

Root lint passed, including the SDK-layer, codegen, RDF-discipline and app-duplication guards. The scoped Turbo run passed all 39 tasks, including 110 shop tests and 4 seller tests. All 397 agent-reference settlement tests passed across 22 files.

The requested Turbo run with every dependency test stalled at `@jeswr/guarded-fetch`. Its focused networking tests and a standalone Node probe both reproduced `listen EPERM` on `127.0.0.1` in the sandbox. The additional whole-package agent-reference test attempt reached its 180-second time limit. Live chain and deployment tests remain unverified.

## Shop test update after the payer reorder

<!-- AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-shoptest) -->

- While the reservation result is held, neither signer runs and no signed order is saved. A duplicate order receives `pending`, and a conflicting order receives `order-conflict`. The successful order waits for the signed write to finish. The test recovers the payment signer and verifies the order message against the same 32-byte nonce. An independent payer setup produces a different nonce.
- A payment admission refusal leaves the store empty and makes no settlement call. A rebuilt payer using the same store and allowing admission reserves and saves the order on retry.
- A reserve call returning `undefined` rejects with `pending`, with neither signer nor `saveSigned` called and no order record in the store.

Mutation checks ran the three tests against a temporary copy of the built payer module. The unmodified copy passed all three. Each of the following changes was tested independently.

| Change in the temporary copy | Observed test failure |
| --- | --- |
| Moved `signAuthorization` before `reserve` | The authorization signer had run while the reservation result was held. |
| Moved `signOrderMessage` before `reserve` | The order-message signer had run while the reservation result was held. |
| Removed `await` from `saveSigned` | The payer returned before the signed order was in the store. |
| Moved reservation before payment admission | The reserve spy recorded a call on the refused attempt. |
| Removed the explicit `reserved` status check | The `pending` assertion received `Cannot persist signed order` from `saveSigned`. |

Verification ran offline with Node 24.

```sh
export PATH=/opt/node24/bin:$PATH
export npm_config_offline=true TURBO_TELEMETRY_DISABLED=1
npx turbo run lint build typecheck test --filter=@jeswr/app-errand-test-shop
pnpm --filter @jeswr/agent-reference exec vitest run test/settlement/x402.test.ts test/settlement/x402-suite.test.ts
```

The Turbo gate passed all 16 tasks, including 110 app tests. The two agent-reference x402 suites passed all 46 tests.
