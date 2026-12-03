<!-- AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-pay) -->
# Errand test-real x402 payments

Beads sst-erl.4 wiring and sst-erl.1 part 3.

## Checkout and recovery

- The worker posts the unsigned order and authenticates the quoted payee and receipt key against the configured HTTPS shop identity. The AWP payment reference commits to the exact quote and shop identity. A local AWP bridge carries those terms through the existing outbound payment gate and device approval. The configured HTTPS origin supplies the trusted shop identity. The only external payment path is the x402 HTTP retry.
- The payer checks Base Sepolia, the specific USDC contract, the USDC/2 signing domain, the RPC chain ID and pre-sign admission. The order store atomically reserves the order ID, once-key and instalment. The signed order, nonce and signing time are durable before the shop receives the authorization. The shopper ledger and pod must agree on a committed spending intent before that dispatch.
- Settlement requires an Ed25519 receipt for the approved order and a matching canonical USDC transaction and logs at the configured Base Sepolia confirmation depth. The worker records the receipt in the authenticated shopper ledger and advances the pod counter. The receipt links to Basescan. The header shows the confirmed spend total separately from the wallet balance.
- The same approval is consumed before the spend-intent checkpoint. An interrupted or unconfirmed checkout keeps its amount held and pauses new spending. Reload and **Reconcile test payment** inspect the original order. When the chain shows the transfer, the payer can recover the receipt using the original signed headers. Finalized evidence of an unused authorization releases the amount. An observed transaction without a matching receipt is shown by hash and keeps the hold.
- The test-mode worker checks for an enforced CSP block on the configured pod and issuer origins before opening the host. Sign-in verifies that the actual issuer is one of these origins. The real output includes `_headers` and Vercel-style `vercel.json` headers. The application and artifact exclusion test checks payment, wallet, recovery and CSP code.

## Interfaces and operation

- `networkedWorld(options)` is the test-real worker's shop adapter. The host provides the checkout gate callback. Shop and RPC access use injected fetch in tests and credential-free, redirect-free requests in the worker. It accepts the deployed two-item catalogue.
- `IndexedDbShopOrderStore` implements the existing `ShopOrderStore`. The wallet and order rows use the test-real IndexedDB namespace. The window projects the wallet address and the USDC balance only. The session's `reconcilePayment()` requests recovery without exposing order credentials.
- The worker imports the reference rail through `@jeswr/agent-reference/settlement/x402/browser-payer`. The source boundary still keeps engine and payer internals away from core tools and the window.
- `X402Suite.reconcileResource()` distinguishes `reserved-unsigned` from a signed order awaiting evidence. `recoverResourceReceipt()` retries an observed transfer's original headers during the authorization window. New signed records include `signedAt` for the RPC log search. Older records use the authorization's lower validity bound.
- Use Node 24 and the [test-real build instructions](README.md#test-real-mode). `VITE_ERRAND_SHOP_ORIGIN` and `VITE_ERRAND_RPC_URL` are required. `VITE_ERRAND_MIN_CONFIRMATIONS` accepts 1, 3, 6, 12 or 32 and defaults to 1. Fund the header address with Base Sepolia USDC through the CDP faucet. The app RPC endpoint uses HTTPS. The shop deploy needs its own RPC and confirmation environment values for receipt recovery.

## Verification

```bash
export PATH=/opt/node24/bin:$PATH
npx turbo run lint build typecheck test --filter=@jeswr/app-agent-chat... --filter=@jeswr/agent-reference...
pnpm run lint:root
pnpm --filter @jeswr/app-agent-chat run test --maxWorkers=1
pnpm --filter @jeswr/agent-reference exec vitest run test/settlement/x402.test.ts test/settlement/x402-suite.test.ts test/settlement/x402-facilitator-http.test.ts
```

- Dependency-inclusive lint, build and typecheck completed all 100 tasks. The dependency-inclusive test gate stopped in `@jeswr/reactive-authentication#test` on sandbox localhost `listen EPERM` errors. The scoped reference settlement run passed 59 tests.
- Root lint passed SDK layers, codegen, RDF discipline, app duplication and the other root checks. No root guard failed because Git was read-only.
- All 432 Errand unit tests passed across split runs. The 321 non-persistence cases passed together on the final source, including the public, artifact and real worker builds. All 111 persistence cases passed in smaller selections.
- Coverage merged from the final-source app run and selected persistence reruns exceeded all app thresholds. It reached 90.37% statements, 86.38% branches, 94.69% functions and 93.84% lines.
- Focused offline coverage exercises the original approval and replacement-mandate paths, disallowed quotes, receipt signature and on-chain checks, confirmation holds, signed-request reuse, stale approval refusal, finalized-unused release, worker output redaction, atomic order identifiers, and withholding untrusted catalogue instructions from the model.

## Deployment checks

Playwright and the deployed Base Sepolia round trip require the orchestrator's browser and network environment. If the existing shop cannot recover a matching receipt within the authorization window, Errand retains the hold. The shop currently accepts a repeat of the signed request only during that window. A separate receipt-retrieval endpoint would extend off-session recovery.
