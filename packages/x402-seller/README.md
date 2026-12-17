<!-- AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-shop) -->
# x402 seller

Framework-neutral WHATWG Request/Response helpers for x402 v2 exact EIP-3009 payments in Base Sepolia USDC. Amounts are decimal strings in atomic units. For example, `"10000"` is 0.01 test USDC.

- `pricedResource({ method, url, description, amount, payTo, maxTimeoutSeconds })` defines the configured resource and requirements. The default authorization timeout is 60 seconds.
- `paymentRequired(priced)` returns an HTTP 402 quote.
- `await createX402Seller({ facilitator, signingJwk, nonces?, confirmOnChain?, now? })` imports an Ed25519 private JWK and returns the public JWK and a `handle(request, priced, fulfill)` method. `fulfill(orderId)` prepares JSON data before payment settles. Keep it free of irreversible effects.
- `NonceStore` provides atomic claims and token-checked completion, release and retry updates. `InMemoryNonceStore` implements it within one process. The exact payload can retry an ambiguous settlement until its authorization expires. A concurrent attempt or a changed payload receives 409. A successful retry receives the stored response. With `confirmOnChain`, a claim with no stored state first checks the chain for that authorization's transfer and issues the receipt from a confirmed transfer, so a retry that reaches a store without the earlier attempt (another process, a restart) is still answered.

The payer sends an `ANSWERABLE-ORDER` header alongside the standard `PAYMENT-SIGNATURE` header. The Answerable header carries the order ID, agreement instance, terms digest, method, resource and random EIP-3009 nonce. An EIP-191 signature from the authorization's wallet binds those fields. The seller authenticates both signatures before calling the facilitator. The seller's retry fingerprint covers both headers.

Set `confirmOnChain({ expected, txHash? })` to require independent evidence before delivery. `expected` contains the network, asset, full authorization and token signature. The optional transaction hash is a facilitator hint. The hook returns the independently verified hash, returns `undefined` when the authorization is unused, or throws when the outcome is uncertain. The test shop's hook checks direct USDC calls and locates matching transfers after ambiguous settlement. Without the hook the facilitator's success report allows the seller to issue the payee statement.

Shop receipts are Ed25519 compact JWSs under the `x402-onchain` v0.1 sketch. The receipt is an Answerable message in the JSON response body and echoes the signed order correlation. When available, `PAYMENT-RESPONSE` carries the standard unsigned facilitator response. The payer verifies the pinned shop signature and canonical USDC call independently of that response. Allowed confirmation depths are 1, 3, 6, 12 and 32, including the inclusion block. Base Sepolia sequencer depth does not establish L1 finality.

Run `pnpm exec turbo run build --filter=@jeswr/x402-seller...` from the workspace root, then `pnpm --filter @jeswr/x402-seller test --maxWorkers=2`.

## Known limit: one transfer, one order (test use only)

The replay store is per instance. When an instance has no record of a signed
authorization that has already settled, it confirms the transfer on chain and
fulfils the order it was asked for. A payer who re-signs the order message with a
new `orderId` and sends it to another instance can therefore receive a second
order and receipt for the same transfer. A third party cannot do this, and the
test shop sells nothing of value, so this is accepted for testnet use. Before any
use with real money, bind the order id into what the payment authorizes or keep
the replay store in shared storage.
