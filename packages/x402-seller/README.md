<!-- AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-shop) -->
# x402 seller

Framework-neutral WHATWG Request/Response helpers for x402 v2 exact EIP-3009 payments in Base Sepolia USDC. Amounts are decimal strings in atomic units. For example, `"10000"` is 0.01 test USDC.

- `pricedResource({ method, url, description, amount, payTo, maxTimeoutSeconds })` defines the configured resource and requirements. The default authorization timeout is 60 seconds.
- `paymentRequired(priced)` returns an HTTP 402 quote.
- `await createX402Seller({ facilitator, signingJwk, nonces?, now? })` imports an Ed25519 private JWK and returns the public JWK and a `handle(request, priced, fulfill)` method. `fulfill(orderId)` prepares JSON data before payment settles. It should be free of irreversible effects.
- `InMemoryNonceStore` implements the injectable `NonceStore` interface. The claim is atomic within one process. A successful retry returns the saved response while the authorization is valid. A conflicting or pending authorization returns 409. A failed or ambiguous settlement retains the claim until expiry.

The Errand quote advertises an `errand-resource-binding` extension. The payer sends the order ID and a salt in that extension. The seller recomputes the EIP-3009 nonce from the method, canonical URL, order ID and salt. This binds the signed amount and recipient to the requested order, including when two resources have the same price.

The seller validates the request before calling `FacilitatorClient.verify` and `settle`. Successful responses carry the standard `PAYMENT-RESPONSE` and a JSON `receipt` with the shop's compact JWS and the proposed profile label. The payer verifies the JWS and independently confirms the transfer on Base Sepolia.

Run `pnpm exec turbo run build --filter=@jeswr/x402-seller...` from the workspace root, then `pnpm --filter @jeswr/x402-seller test`.
