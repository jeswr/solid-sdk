// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-shop)
import { expect, it, vi } from "vitest";
import { HttpFacilitatorClient } from "../../src/settlement/x402/facilitator-http.js";
import type { FetchFn } from "../../src/settlement/x402/network-io.js";
import { BASE_SEPOLIA_USDC, type PaymentPayload } from "../../src/settlement/x402/real-objects.js";

const payer = `0x${"11".repeat(20)}`;
const payTo = `0x${"22".repeat(20)}`;
const transaction = `0x${"33".repeat(32)}`;
const { asset, network, domain } = BASE_SEPOLIA_USDC;
const payload: PaymentPayload = {
  x402Version: 2,
  resource: { url: "https://shop.example/api/orders/sticker" },
  accepted: {
    scheme: "exact",
    network,
    asset,
    payTo,
    amount: "10000",
    maxTimeoutSeconds: 60,
    extra: { name: domain.name, version: domain.version },
  },
  payload: {
    signature: `0x${"44".repeat(65)}`,
    authorization: {
      from: payer,
      to: payTo,
      value: "10000",
      nonce: transaction,
      validAfter: "1",
      validBefore: "60",
    },
  },
};
const success = { success: true, network, payer, transaction };
const url = "https://facilitator.example/facilitator";

it("uses the v2 envelopes and keeps a facilitator URL path prefix", async () => {
  const transport = vi
    .fn<FetchFn>()
    .mockResolvedValueOnce(Response.json({ isValid: true, payer }))
    .mockResolvedValueOnce(Response.json(success))
    .mockResolvedValueOnce(
      Response.json({
        kinds: [{ x402Version: 2, network, scheme: "exact" }],
        extensions: [],
        signers: { "eip155:*": [payer] },
      }),
    );
  const client = new HttpFacilitatorClient({ url, fetch: transport });
  expect(await client.verify(payload, 5, payload.accepted)).toEqual({ isValid: true, payer });
  expect(await client.settle(payload, 5, payload.accepted)).toEqual(success);
  expect((await client.supported()).kinds[0]?.network).toBe(network);
  for (const [i, operation] of ["verify", "settle"].entries()) {
    expect(transport.mock.calls[i]?.[0]).toBe(`${url}/${operation}`);
    expect(JSON.parse(String(transport.mock.calls[i]?.[1]?.body))).toEqual({
      x402Version: 2,
      paymentPayload: payload,
      paymentRequirements: payload.accepted,
    });
  }
  expect(transport.mock.calls[2]?.[0]).toBe(`${url}/supported`);
  expect(transport.mock.calls[0]?.[1]?.redirect).toBe("error");
});

it.each([
  { transaction: undefined },
  { transaction: "sha-256:ledger" },
  { transaction: "0x1234" },
  { network: "eip155:8453" },
  { errorReason: "settlement_pending" },
  { more: true },
])("rejects malformed settlement evidence (%j)", async (change) => {
  const client = new HttpFacilitatorClient({
    url,
    fetch: async () => Response.json({ ...success, ...change }),
  });
  await expect(client.settle(payload, 5, payload.accepted)).rejects.toThrow(
    "Invalid facilitator response",
  );
});

it("preserves inconsistent settlement echoes as supporting evidence", async () => {
  const response = { ...success, payer: payTo, amount: "2" };
  const client = new HttpFacilitatorClient({ url, fetch: async () => Response.json(response) });
  await expect(client.settle(payload, 5, payload.accepted)).resolves.toEqual(response);
});

it("allows a pending failure with its broadcast hash and refuses one without it", async () => {
  const pending = { success: false, network, transaction, errorReason: "settlement_pending" };
  const client = new HttpFacilitatorClient({
    url,
    fetch: vi
      .fn<FetchFn>()
      .mockResolvedValueOnce(Response.json(pending, { status: 402 }))
      .mockResolvedValueOnce(Response.json({ ...pending, transaction: "" })),
  });
  expect(await client.settle(payload, 5, payload.accepted)).toEqual(pending);
  await expect(client.settle(payload, 5, payload.accepted)).rejects.toThrow(
    "Invalid facilitator response",
  );
});

it("rejects unsafe requirements before transport, including on verify", async () => {
  const transport = vi.fn<FetchFn>();
  const client = new HttpFacilitatorClient({ url, fetch: transport });
  for (const change of [{ network: "eip155:8453" }, { asset: payTo }]) {
    const accepted = { ...payload.accepted, ...change } as PaymentPayload["accepted"];
    await expect(client.verify({ ...payload, accepted }, 5, accepted)).rejects.toThrow();
  }
  expect(transport).not.toHaveBeenCalled();
});

it("enforces a deadline even if an injected fetch ignores its signal", async () => {
  const transport = vi.fn<FetchFn>().mockImplementation(() => new Promise(() => {}));
  const client = new HttpFacilitatorClient({ url, fetch: transport, timeoutMs: 10 });
  await expect(client.supported()).rejects.toThrow("Invalid facilitator response");
  expect(transport.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
});

it("rejects oversize streaming responses, duplicate JSON, and malformed supported/verify shapes", async () => {
  for (const body of [
    " ".repeat(65_537),
    '{"kinds":[],"kinds":[],"extensions":[],"signers":{}}',
    '{"kinds":[],"extensions":[],"signers":{"eip155:*":["bad"]}}',
  ]) {
    const client = new HttpFacilitatorClient({ url, fetch: async () => new Response(body) });
    await expect(client.supported()).rejects.toThrow("Invalid facilitator response");
  }
  const client = new HttpFacilitatorClient({
    url,
    fetch: async () => Response.json({ isValid: true, payer: payTo }),
  });
  await expect(client.verify(payload, 5, payload.accepted)).rejects.toThrow(
    "Invalid facilitator response",
  );
});

it("cancels the response body when its stream stalls", async () => {
  const cancel = vi.fn();
  const response = new Response(new ReadableStream({ pull: () => new Promise(() => {}), cancel }));
  const client = new HttpFacilitatorClient({
    url,
    fetch: async () => response,
    timeoutMs: 15,
  });
  await expect(client.supported()).rejects.toThrow("Invalid facilitator response");
  expect(cancel).toHaveBeenCalledOnce();
});
