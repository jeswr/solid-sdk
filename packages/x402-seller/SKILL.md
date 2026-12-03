---
name: x402-seller
description: Use when serving a priced WHATWG HTTP resource with x402 exact EIP-3009 on Base Sepolia, configuring a seller nonce store, or signing an Errand shop receipt.
---

<!-- AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-shop) -->
# x402 seller

Use `pricedResource` to pin the method, URL, recipient and atomic USDC amount. Use `paymentRequired` for a standalone 402 quote. Create a seller with `createX402Seller({ facilitator, signingJwk, nonces, confirmOnChain, now })` and call `seller.handle(request, priced, fulfill)`. The settlement path supports Base Sepolia USDC. The `fulfill` callback prepares JSON before settlement and must avoid irreversible effects.

Publish `seller.publicJwk` in the shop identity. Keep the Ed25519 private JWK in server configuration. The Errand payer validates the resource-bound authorization, checks the shop JWS and confirms the matching transfer on chain. Use `NonceStore` for atomic claims and exact-payload retries shared between function instances. `InMemoryNonceStore` covers a single process. Set `confirmOnChain` to require a chain check before delivery. The hook also supports looking up the transfer on an ambiguous retry.
