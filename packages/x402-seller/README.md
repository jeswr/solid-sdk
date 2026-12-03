<!-- AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-shop) -->
# x402 seller

Framework-neutral WHATWG Request/Response helpers for x402 v2 exact EIP-3009 payments in Base Sepolia USDC. Amounts are decimal strings in atomic units. For example, `"10000"` is 0.01 test USDC.

- `pricedResource({ method, url, description, amount, payTo, maxTimeoutSeconds })` defines the configured resource and requirements. The default authorization timeout is 60 seconds.
- `paymentRequired(priced)` returns an HTTP 402 quote.
- `await createX402Seller({ facilitator, signingJwk, nonces?, confirmOnChain?, now? })` imports an Ed25519 private JWK and returns the public JWK and a `handle(request, priced, fulfill)` method. `fulfill(orderId)` prepares JSON data before payment settles. Keep it free of irreversible effects.
- `NonceStore` provides atomic claims and token-checked completion, release and retry updates. `InMemoryNonceStore` implements it within one process. The exact payload can retry an ambiguous settlement until its authorization expires. A concurrent attempt or a changed payload receives 409. A successful retry receives the stored response.

The Errand quote advertises an `errand-resource-binding` extension. The payer sends the order ID, agreement terms digest and once-key-derived salt. The seller recomputes the signed EIP-3009 nonce from those fields, the method and the canonical URL. This prevents reuse at another resource with the same price.

By default the seller delivers on the facilitator's success report. Set `confirmOnChain({ expected, validAfter, validBefore, txHash? })` to require an independent check before delivery. With a hash supplied, the hook must confirm and return that same hash. On an ambiguous retry the seller calls the hook without a hash. The hook can discover and confirm the matching transaction, return `undefined` for an unused authorization, or throw if the outcome is uncertain. Without the hook, the seller retries the same authorization through the facilitator. A failed hook leaves the exact authorization eligible for another retry before expiry.

Shop receipts are Ed25519 compact JWSs under the `x402-onchain` v0.1 sketch. The payer verifies the pinned shop signature, independently checks the canonical Base Sepolia transfer and records the accepted nonce. When available, `PAYMENT-RESPONSE` carries unsigned facilitator supporting evidence. Base Sepolia confirmation depth is a configured threshold. A mainnet implementation would need a `finalized` check.

Run `pnpm exec turbo run build --filter=@jeswr/x402-seller...` from the workspace root, then `pnpm --filter @jeswr/x402-seller test --maxWorkers=2`.
