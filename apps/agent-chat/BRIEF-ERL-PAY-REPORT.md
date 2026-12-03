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

## Fix 1

- Test-real spending now requires an in-sync pod counter and a successful hold restore. The host rebuilds holds from the authenticated ledger and the signed IndexedDB orders. A receipt or finalized-unused record resolves its own order ID. An accepted order still awaiting its shopper ledger receipt is reconciled so it can be included in recorded spend. Checkpoints retain the reservation evidence needed to release unresolved orders. The refresh requested by a release is scoped to that operation.
- A trust answer that admits a provider payment completes checkout through the spending intent and the same verification path as a payment approval. The log search begins at the later of `validAfter + 1` and `signedAt - 120s`. Orders saved before `signedAt` was recorded still search from `validAfter + 1`.
- `VITE_ERRAND_SHOP_PAYTO` and `VITE_ERRAND_SHOP_RECEIPT_KID` optionally pin the payee address and Ed25519 JWK thumbprint before signing, including for approvals loaded from an earlier build. The README recommends both pins for shared deployments and documents the test-shop spending limit and same-origin wallet-key access.
- Run `pnpm run build:real` in `apps/agent-chat` with the documented real-mode configuration. It emits the preview files and a Vercel Build Output API v3 deployment under `.vercel/output`. Vercel serves the worker CSP from the generated route. The worker still checks CSP enforcement at start-up.

`pnpm run lint:root` passed, including SDK layers, codegen, RDF discipline and app duplication. The dependency-inclusive Turbo lint, build and typecheck run passed all 100 tasks. The requested run including dependency tests stopped on `@jeswr/reactive-authentication#test`, where the sandbox denied binds to `127.0.0.1` with `listen EPERM`. The scoped x402 settlement run passed all 59 tests. An offline `build:real` produced the version 3 Vercel config, the exact worker CSP route and the static site. Playwright and deployment verification are assigned to the orchestrator.

All 439 app unit tests passed across split runs. The combined run lost a Vitest worker during the incremental-load file. All 13 cases in that file passed in isolation, and 111 persistence cases passed across seven selections. The merged V8 coverage exceeded the app thresholds at 91.05% statements, 87.28% branches, 94.76% functions and 94.41% lines. The regression tests cover independent holds, pod recovery, signed orders without a committed intent, a trust answer that admits payment, the clock-skew search window, identity pins, release refresh and the generated Vercel route.

## Fix 2

- Signed orders reconcile against the stored quote and shop public key. `storedShopConfirmationDepth(policy, identity)` reconstructs the original depth by matching the policy commitment against 1, 3, 6, 12 and 32. The configured RPC still has to prove Base Sepolia settlement at that depth. A shop-origin change permits chain reconciliation and checks of saved receipts. Receipt retries need the original shop to be the configured origin. When the original settings cannot be recovered or the new build blocks the needed shop request, Errand lists the affected order IDs and retains their holds.
- `pnpm run build:real` stages preview files in `.real-deploy/dist` and Vercel Build Output API v3 files in `.real-deploy/.vercel/output`. The README documents `node scripts/deploy-real.mjs --project <name> --scope <team>` from `apps/agent-chat` after Jesse's approval. The script links the isolated staging directory, checks the linked ID against the public project link when present and defaults to preview. An approved production deployment requires `--prod`.
- **Reconcile test payment** offers **Abandon this hold** when the client and observed chain head are past the authorization window and the stored order's confirmation policy is satisfied. `abandonPaymentHold(orderId, authorize)` uses the existing passkey ceremony with an order- and transaction-bound challenge. It rechecks canonical transfer evidence after the ceremony. The authenticated ledger records the order ID, transaction, amount and confirmation block. The hold clears after checkpointing the paid outcome. Reload includes the amount in total spend and preserves its mandate debit.
- The recovery tests use two independent signed orders with readable quotes. They exercise higher and lower build confirmation settings, changed shop identity pins, a changed shop origin with a saved receipt, and an order ID notice when the new origin blocks receipt recovery. Worker tests cover both expiry clocks, insufficient confirmations, cancelled or unbound verification, lost confirmations during verification, and durable accounting. The build test preserves a stand-in public link, prebuilt output and bundle. The CLI tests substitute a local runner.

### Verification

- `pnpm run lint:root` passed, including SDK layers, codegen, RDF discipline and app duplication. Git permissions did not block a root guard. Dependency-inclusive Turbo lint, build and typecheck passed all 100 tasks.
- The required dependency-inclusive Turbo run with tests stopped in `@jeswr/reactive-authentication#test` because the sandbox denied localhost listeners with `EPERM`. I stopped the standalone unsharded reference corpus run after 12 minutes and ran `pnpm --filter @jeswr/agent-reference exec vitest run --maxWorkers=2 test/settlement`. All 397 settlement cases passed in 22 files, including the 59 x402 cases.
- An offline `pnpm run build:real` using fixture origins emitted the isolated static files and version 3 Vercel config with the worker CSP route. The deployment guard and build-exclusion run passed nine cases. The guard uses a fake CLI runner. Playwright and the live Base Sepolia acceptance run remain with the orchestrator. Deployment requires Jesse's approval.
- All 452 app unit cases passed across the general run, the persistence and incremental-load splits, and the final payment and deployment reruns. Merged V8 coverage was 90.92% statements, 87.04% branches, 94.73% functions and 94.37% lines. All four measures exceeded the app thresholds.

## Fix 3

- From `apps/agent-chat`, run `ERRAND_REAL_PROJECT_ID=prj_example node scripts/deploy-real.mjs --project errand-test-real --scope team-slug` with the approved project's settings after `pnpm run build:real`. The script verifies the linked ID against the configured ID before upload. It reads project ID values from all `.github/workflows/*.yml` files at runtime and blocks those IDs, the known public explorer ID, and a local public link when present. It also checks the requested and linked names against the explorer workflow. Preview remains the default.
- `abandonPaymentHold(orderId, authorize)` uses the principal signing path. The `errand-x402-paid-without-receipt` entry stores the passkey-authorized JWS with the order ID, order binding, amount and outcome evidence. Restore checks the principal key, signature type and exact decision content before recognizing that spend. An unsigned abandon entry from an earlier build prevents payment restoration.
- The spend intent records the original authorization's `validBefore` before dispatch. If the IndexedDB order row is missing at or after that time, `abandonablePayments` exposes an `unverified: true` option. **Record as spent, unverified** requires a passkey, rechecks the missing row and deadline, and retains the full mandate debit. The test-wallet spend display includes the unverified subtotal across reloads. Older holds whose ledger intent lacks `validBefore` still require the original order row for recovery.
- Regression tests cover the Vercel guards with a stub runner, refused restore of missing, malformed and mismatched decision proofs under valid ledger and pod seals, and expiry and passkey checks for a missing row. They also verify the debit remains and that the recovery UI is compiled out of the public and artifact builds.

### Verification

- `pnpm run lint:root` passed, including SDK layers, codegen, RDF discipline and app duplication. No root guard was blocked by the read-only Git directory.
- `npx turbo run lint build typecheck --filter=@jeswr/app-agent-chat...` passed all 100 tasks. Adding `test` to that dependency-inclusive gate stopped in `@jeswr/reactive-authentication#test` on localhost listeners denied by the sandbox with `EPERM`.
- `VITEST_MAX_WORKERS=2 npx turbo run lint build typecheck test --env-mode=loose --filter=@jeswr/app-agent-chat` passed all 23 tasks. All 464 app tests passed in 34 files, including the public, artifact and test-real builds. Coverage exceeded all thresholds at 91.18% statements, 87.38% branches, 95.01% functions and 94.57% lines. Turbo emitted read-only filesystem warnings and completed the scoped tasks.
- The deployment tests used a stubbed Vercel CLI. Live deployment and the Base Sepolia acceptance run remain with the orchestrator.

## Fix 4

- The test-real deploy command takes `ERRAND_REAL_PROJECT_ID`, `ERRAND_REAL_ORG_ID` and `--scope <team-slug>`. It clears any prior staging link and checks the project ID against the public IDs from `.yml` and `.yaml` workflows, the local public link and the known explorer ID. It writes the staging link directly from the two validated ID values and removes it if deployment fails. The command drops `--project` and defaults to preview. Production requires `--prod`.
- App lint passed on Node 24 with seven existing warnings in `src/styles.css` and `test/trace.test.ts`. All 20 focused Vitest cases passed offline, including public ID refusal with no staging link, `.yaml` workflow IDs, cleanup after a thrown deploy step and explicit production selection.
