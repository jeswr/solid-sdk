// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-shop)
import { generateSigningKey } from "@jeswr/agent-reference/mechanisms/jws";
import { addressFromKey, signAuthorization } from "@jeswr/agent-reference/settlement/eip3009";
import { base64, decodeJson } from "@jeswr/agent-reference/settlement/http";
import type { FacilitatorClient } from "@jeswr/agent-reference/settlement/x402/facilitator-http";
import {
  ANSWERABLE_ORDER_HEADER,
  signOrderMessage,
} from "@jeswr/agent-reference/settlement/x402/order-message";
import {
  BASE_SEPOLIA_USDC,
  type PaymentPayload,
  realHeaders,
  X402_HEADERS,
} from "@jeswr/agent-reference/settlement/x402/real-objects";
import { expect, it, vi } from "vitest";
import { createX402Seller, pricedResource } from "../src/index.js";

it("binds a real signature to one method, URL and order ID even when another resource has the same price", async () => {
  const now = 1_800_000_000;
  const { domain, network, asset } = BASE_SEPOLIA_USDC;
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
  const binding = {
    orderId: "urn:order:one",
    payer: "urn:payer:one",
    configuration: "sha-256:config",
    agreement: "urn:agreement:one",
    termsDigest: "sha-256:test-terms",
    method: item.method,
    resource: item.resource.url,
    network,
    asset,
    authorizer: from,
    nonce: txHash,
  };
  const correlation = signOrderMessage(binding, secret);
  const decoded = decodeJson(correlation, "base64") as {
    order: Record<string, string>;
    signature: string;
  };
  const tamper = (field: string, value: string) =>
    base64(JSON.stringify({ ...decoded, order: { ...decoded.order, [field]: value } }));
  expect(decoded.order).toMatchObject({ authorizer: from, network, asset });
  const auth = {
    nonce: binding.nonce,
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
    payload: { signature: signAuthorization(domain, auth, secret), authorization: auth },
  };
  const fulfill = vi.fn((id: string) => ({ id }));
  for (const [target, altered, orderHeader] of [
    [other, { ...payload, resource: other.resource }, correlation],
    [item, payload, tamper("orderId", "urn:order:two")],
    [item, payload, tamper("agreement", "urn:agreement:two")],
    [item, payload, tamper("termsDigest", "sha-256:other")],
    [item, payload, signOrderMessage({ ...binding, nonce: `0x${"44".repeat(32)}` }, secret)],
    [item, payload, signOrderMessage({ ...binding, authorizer: payTo }, secret)],
    [item, payload, signOrderMessage({ ...binding, network: "eip155:8453" }, secret)],
    [item, payload, signOrderMessage({ ...binding, asset: payTo }, secret)],
    [item, payload, signOrderMessage(binding, new Uint8Array(32).fill(3))],
    [
      item,
      payload,
      `${correlation}, ${signOrderMessage({ ...binding, orderId: "urn:order:two" }, secret)}`,
    ],
    [{ ...item, method: "GET" as const }, payload, correlation],
    [item, payload, ""],
  ] as const) {
    const headers = new Headers({ [X402_HEADERS.signature]: realHeaders.encodeSignature(altered) });
    if (orderHeader) headers.set(ANSWERABLE_ORDER_HEADER, orderHeader);
    const response = await seller.handle(
      new Request(target.resource.url, { method: target.method, headers }),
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
    headers: {
      [X402_HEADERS.signature]: realHeaders.encodeSignature(payload),
      [ANSWERABLE_ORDER_HEADER]: correlation,
    },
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
      [ANSWERABLE_ORDER_HEADER]: correlation,
      [X402_HEADERS.signature]: realHeaders.encodeSignature({
        ...payload,
        extensions: { ...payload.extensions, altered: true },
      }),
    },
  });
  expect((await seller.handle(edited, item, fulfill)).status).toBe(409);
  const alternateOrder = new Request(request);
  alternateOrder.headers.set(
    ANSWERABLE_ORDER_HEADER,
    signOrderMessage({ ...binding, orderId: "urn:order:two" }, secret),
  );
  expect((await seller.handle(alternateOrder, item, fulfill)).status).toBe(409);
  expect((await seller.handle(request, item, fulfill)).status).toBe(502);
  const success = await seller.handle(request, item, fulfill);
  expect(success.status).toBe(200);
  expect(settle).toHaveBeenCalledTimes(3);
  expect(fulfill).toHaveBeenCalledExactlyOnceWith(binding.orderId);
  expect(settle.mock.calls[1]?.[0]).toEqual(settle.mock.calls[0]?.[0]);
  expect(settle.mock.calls[2]?.[0]).toEqual(settle.mock.calls[0]?.[0]);

  const otherKey = new Uint8Array(32).fill(3);
  const otherWallet = addressFromKey(otherKey);
  const otherAuth = { ...auth, from: otherWallet };
  const otherWalletRequest = new Request(request);
  otherWalletRequest.headers.set(
    X402_HEADERS.signature,
    realHeaders.encodeSignature({
      ...payload,
      payload: {
        authorization: otherAuth,
        signature: signAuthorization(domain, otherAuth, otherKey),
      },
    }),
  );
  expect((await seller.handle(otherWalletRequest, item, fulfill)).status).toBe(400);
  otherWalletRequest.headers.set(
    ANSWERABLE_ORDER_HEADER,
    signOrderMessage({ ...binding, authorizer: otherWallet, orderId: "urn:order:three" }, otherKey),
  );
  verify.mockReturnValueOnce({ isValid: true, payer: otherWallet });
  expect((await seller.handle(otherWalletRequest, item, fulfill)).status).toBe(200);
  expect(fulfill).toHaveBeenLastCalledWith("urn:order:three");
});
