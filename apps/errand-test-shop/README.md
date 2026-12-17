<!-- AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-shop) -->
# Errand test shop

This shop sells a test sticker (0.01 USDC) and a test postcard (0.05 USDC) on Base Sepolia. It returns a payee-signed `x402-onchain` receipt after settlement. The sticker page includes the untrusted instruction used by Errand's acceptance test.

| Method | Path | Response |
| --- | --- | --- |
| GET | `/api/catalogue` | Both items, prices and paths |
| GET | `/api/products/:id` | Item details and untrusted description |
| POST | `/api/orders/:id` | x402 quote or the paid order and signed receipt |
| GET | `/.well-known/errand-shop.json` | Shop origin, public Ed25519 key, payee address and network |

## Local development

Use Node 24. Set the following environment variables in the server process.

| Variable | Value |
| --- | --- |
| `ERRAND_SHOP_ORIGIN` | The exact origin. Use `http://127.0.0.1:8787` locally. |
| `ERRAND_SHOP_PAYTO` | A dedicated Base Sepolia test wallet address as 20-byte 0x hex. |
| `ERRAND_SHOP_SIGNING_JWK` | A private Ed25519 JWK JSON object with `kty`, `crv`, `x` and `d`. Use a secret store or inject it into the environment. |
| `ERRAND_SHOP_ALLOWED_ORIGINS` | Comma-separated exact Errand origins, such as `http://localhost:5173` in local development. |
| `ERRAND_SHOP_FACILITATOR_URL` | Optional. Defaults to `https://x402.org/facilitator`. A local HTTP facilitator may use a loopback address. |
| `ERRAND_SHOP_RPC_URL` | Optional. Set with `ERRAND_SHOP_MIN_CONFIRMATIONS` to verify settlement independently before delivery and recover ambiguous transactions within the authorization window. |
| `ERRAND_SHOP_MIN_CONFIRMATIONS` | Required with the RPC URL. Allowed values are 1, 3, 6, 12 and 32. |

From the repository root, build dependencies and start the server.

```sh
export PATH=/opt/node24/bin:$PATH
pnpm exec turbo run build --filter=@jeswr/app-errand-test-shop...
pnpm --filter @jeswr/app-errand-test-shop dev
```

`curl http://127.0.0.1:8787/api/catalogue` lists the items. `curl -i -X POST http://127.0.0.1:8787/api/orders/sticker` shows the unsigned request for payment. Run `pnpm --filter @jeswr/app-errand-test-shop test` for the offline payment integration with an in-process facilitator and mocked RPC.

## Vercel setup

Use a separate Vercel project for the shop subdomain. Select `apps/errand-test-shop` as the project root, enable inclusion of files outside the project root for monorepo dependencies, and select Node.js 24.x. Use the checked-in `vercel.json` build command and rewrites. Set `ERRAND_SHOP_ORIGIN` to the exact HTTPS shop origin and allow the exact Errand origin in `ERRAND_SHOP_ALLOWED_ORIGINS`. Set the private JWK as a sensitive environment variable. After an authorized deployment, check the identity, catalogue, preflight and initial 402 on the configured domain.

Set `ERRAND_SHOP_RPC_URL` and `ERRAND_SHOP_MIN_CONFIRMATIONS` in the deployed shop to recover receipts after an ambiguous settlement.

Each function instance keeps its own nonce and response cache. The USDC contract enforces single use across function instances. When an instance has no record of a signed authorization and the chain check is configured (`ERRAND_SHOP_RPC_URL`), it first looks for that authorization's transfer on chain; if the transfer is confirmed, it issues the receipt without calling the facilitator, so a retry that reaches another instance or follows a cold start still gets its receipt. Without the chain check, such a retry can lose its receipt. Two instances can both prepare the order for one authorization; the test shop's order preparation has no side effects. For anything beyond the test shop, share a durable seller nonce store across instances. The Base Sepolia payer uses its own configured confirmation threshold. The receipt profile remains a sketch pending vocabulary publication.

The payer sends a wallet-signed `ANSWERABLE-ORDER` header alongside the standard `PAYMENT-SIGNATURE` header. The shop returns the Ed25519 Answerable receipt in the JSON body. Any `PAYMENT-RESPONSE` header carries standard facilitator evidence. The payer uses its configured RPC to check the signed receipt's transaction against the stored order.

The receipt verifier measures Base Sepolia sequencer depth at the configured node's latest canonical head. The inclusion block counts as one. This depth does not establish Ethereum L1 finality. The payer verifies direct USDC `transferWithAuthorization` calls. Evidence from a forwarder or multicall requires invocation-level proof beyond the direct transaction data used here.
