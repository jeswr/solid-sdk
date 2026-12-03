// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-shop)
import { generateSigningKey } from "@jeswr/agent-reference/mechanisms/jws";
import { addressFromKey, signAuthorization } from "@jeswr/agent-reference/settlement/eip3009";
import type { FacilitatorClient } from "@jeswr/agent-reference/settlement/x402/facilitator-http";
import {
  BASE_SEPOLIA_USDC,
  ERRAND_RESOURCE_BINDING,
  type PaymentPayload,
  realHeaders,
  resourceNonce,
  X402_HEADERS,
} from "@jeswr/agent-reference/settlement/x402/real-objects";
import { expect, it, vi } from "vitest";
import { createX402Seller, pricedResource } from "../src/index.js";

it("binds a real signature to one method, URL and order ID even when another resource has the same price", async () => {
  const now = 1_800_000_000;
  const { domain, network } = BASE_SEPOLIA_USDC;
  const payTo = `0x${"22".repeat(20)}`;
  const txHash = `0x${"33".repeat(32)}`;
  const secret = new Uint8Array(32).fill(9);
  const from = addressFromKey(secret);
  const args = { method: "POST" as const, description: "Test item", amount: "10000", payTo };
  const item = pricedResource({ ...args, url: "https://shop.example/one" });
  const other = pricedResource({ ...args, url: "https://shop.example/two" });
  const { privateJwk } = await generateSigningKey();
  const verify = vi.fn<FacilitatorClient["verify"]>(() => ({ isValid: true, payer: from }));
  const settle = vi.fn<FacilitatorClient["settle"]>(() => ({
    success: true,
    network,
    transaction: txHash,
  }));
  const seller = await createX402Seller({
    signingJwk: privateJwk,
    now: () => now,
    facilitator: { verify, settle, supported: () => ({ kinds: [], extensions: [], signers: {} }) },
  });
  const binding = { orderId: "urn:order:one", termsDigest: "sha-256:test-terms", salt: txHash };
  const auth = {
    nonce: resourceNonce(item.method, item.resource.url, binding),
    from,
    to: payTo,
    value: args.amount,
    validAfter: String(now - 1),
    validBefore: String(now + 60),
  };
  const payload: PaymentPayload = {
    x402Version: 2,
    accepted: item.requirements,
    resource: item.resource,
    extensions: { [ERRAND_RESOURCE_BINDING]: binding },
    payload: { signature: signAuthorization(domain, auth, secret), authorization: auth },
  };
  const fulfill = vi.fn((id: string) => ({ id }));
  for (const [target, altered] of [
    [other, { ...payload, resource: other.resource }],
    [
      item,
      {
        ...payload,
        extensions: { [ERRAND_RESOURCE_BINDING]: { ...binding, orderId: "urn:order:two" } },
      },
    ],
    [
      item,
      {
        ...payload,
        extensions: { [ERRAND_RESOURCE_BINDING]: { ...binding, termsDigest: "sha-256:other" } },
      },
    ],
    [{ ...item, method: "GET" as const }, payload],
  ] as const) {
    const response = await seller.handle(
      new Request(target.resource.url, {
        method: target.method,
        headers: { [X402_HEADERS.signature]: realHeaders.encodeSignature(altered) },
      }),
      target,
      fulfill,
    );
    expect(response.status).toBe(400);
  }
  expect(verify).not.toHaveBeenCalled();
  expect(fulfill).not.toHaveBeenCalled();
  expect(settle).not.toHaveBeenCalled();

  const request = new Request(item.resource.url, {
    method: item.method,
    headers: { [X402_HEADERS.signature]: realHeaders.encodeSignature(payload) },
  });
  verify.mockReturnValueOnce({ isValid: false, invalidReason: "insufficient_funds" });
  const refusal = await seller.handle(request, item, fulfill);
  expect(refusal.status).toBe(402);
  expect(settle).not.toHaveBeenCalled();
  expect(fulfill).not.toHaveBeenCalled();
  settle.mockReturnValueOnce({
    success: false,
    transaction: txHash,
    network,
    errorReason: "settlement_pending",
  });
  settle.mockImplementationOnce(() => {
    throw new Error("Lost response");
  });
  expect((await seller.handle(request, item, fulfill)).status).toBe(402);
  const edited = new Request(request, {
    headers: {
      [X402_HEADERS.signature]: realHeaders.encodeSignature({
        ...payload,
        extensions: { ...payload.extensions, altered: true },
      }),
    },
  });
  expect((await seller.handle(edited, item, fulfill)).status).toBe(409);
  expect((await seller.handle(request, item, fulfill)).status).toBe(502);
  const success = await seller.handle(request, item, fulfill);
  expect(success.status).toBe(200);
  expect(settle).toHaveBeenCalledTimes(3);
  expect(fulfill).toHaveBeenCalledExactlyOnceWith(binding.orderId);
  expect(settle.mock.calls[1]?.[0]).toEqual(settle.mock.calls[0]?.[0]);
  expect(settle.mock.calls[2]?.[0]).toEqual(settle.mock.calls[0]?.[0]);
});
