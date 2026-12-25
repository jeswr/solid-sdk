// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-pay)
import { paymentDigest } from "@jeswr/agent-reference/gates/payment";
import { generateSigningKey } from "@jeswr/agent-reference/mechanisms/jws";
import {
  PaymentAgreementNode,
  PaymentFacts,
  paymentOnceKey,
} from "@jeswr/agent-reference/model/payment";
import { publishProtocolKey } from "@jeswr/agent-reference/settlement/adapter";
import { addressFromKey } from "@jeswr/agent-reference/settlement/eip3009";
import {
  BASE_SEPOLIA_USDC,
  newTestnetWalletKey,
  X402Suite,
} from "@jeswr/agent-reference/settlement/x402/index";
import { accountIri } from "@jeswr/agent-reference/settlement/x402/lift";
import type { ShopOrderReservation } from "@jeswr/agent-reference/settlement/x402/order-store";
import { realHeaders } from "@jeswr/agent-reference/settlement/x402/real-objects";
import { expect, it, vi } from "vitest";
import { IndexedDbShopOrderStore } from "../src/engine/host/real-payment-storage.js";
import type { TestRealTransaction } from "../src/engine/storage.js";

const at = (offset: number) => new Date((1_800_000_000 + offset) * 1000).toISOString();

function transactionalRecords(): TestRealTransaction {
  let rows = new Map<string, unknown>();
  let tail = Promise.resolve();
  return (_mode, run) => {
    const task = tail.then(async () => {
      const staged = new Map(rows);
      const output = await run({
        async get<T>(id: string) {
          return structuredClone(staged.get(id)) as T | undefined;
        },
        async list<T>(prefix: string) {
          return [...staged.entries()].flatMap(([id, row]) =>
            id.startsWith(prefix) ? [structuredClone(row) as T] : [],
          );
        },
        async put(id, value) {
          staged.set(id, structuredClone(value));
        },
        async delete(id) {
          staged.delete(id);
        },
        async deleteAll(prefix) {
          for (const id of [...staged.keys()]) if (id.startsWith(prefix)) staged.delete(id);
        },
      });
      rows = staged;
      return output;
    });
    tail = task.then(
      () => {},
      () => {},
    );
    return task;
  };
}

async function fixture(failure?: "future start" | "long window" | "correlation limit" | "admit") {
  const payerParty = "urn:test:payer";
  const shopParty = "urn:test:shop";
  const origin = "https://shop.example";
  const request = new Request(`${origin}/order`, { method: "POST" });
  const { network, asset } = BASE_SEPOLIA_USDC;
  const payTo = `0x${"12".repeat(20)}`;
  const account = accountIri(payTo, network);
  const [{ key: payer }, { key: shop }] = await Promise.all([
    generateSigningKey(),
    generateSigningKey(),
  ]);
  const secret = newTestnetWalletKey();
  const address = addressFromKey(secret);
  const orders = new IndexedDbShopOrderStore(transactionalRecords());
  const reserve = vi.spyOn(orders, "reserve");
  const admit = vi.fn(async (_source, step) => {
    if (step === "payment" && failure === "admit") throw new Error("The host did not admit it.");
  });
  const quote = realHeaders.encodeRequired({
    x402Version: 2,
    resource: { url: request.url },
    accepts: [
      {
        scheme: "exact",
        network,
        asset,
        payTo,
        amount: "10000",
        maxTimeoutSeconds: 60,
        extra: { name: "USDC", version: "2" },
      },
    ],
  });
  const suite = new X402Suite({
    http: {
      origin,
      rpcUrl: "https://rpc.example",
      minimumConfirmations: 1,
      orders,
      fetch: async () =>
        new Response(null, { status: 402, headers: { "PAYMENT-REQUIRED": quote } }),
    },
    currency: "USD",
    now: () => at(0),
    admit,
    settlementKey: secret,
    payer: { party: payerParty, identity: payer, account: address },
    merchant: { party: shopParty, identity: shop, account: payTo },
    keyStatement: await publishProtocolKey(payer, {
      type: "SettlementKey",
      party: payerParty,
      suite: "x402",
      algorithm: "secp256k1",
      publicKey: address,
      validFrom: at(-15),
      validUntil: at(300),
    }),
  });
  const agreement = PaymentAgreementNode.create({
    digest: "sha-256:approved",
    payer: payerParty,
    payee: shopParty,
    service: "Test sticker",
    amount: "0.01",
    currency: "USD",
    validFrom: at(failure === "future start" ? 120 : -10),
    validUntil: at(300),
    offerProof: "test-offer",
    acceptanceProof: "test-acceptance",
  });
  const invoice = suite.lift(
    await suite.requestResource(
      request,
      { agreement, invoice: "urn:test:invoice", account, dueDate: at(55) },
      { party: shopParty },
    ),
  );
  const facts = PaymentFacts.create({
    id: failure === "correlation limit" ? `urn:test:${"0".repeat(1025)}` : "urn:test:order",
    agreement: "sha-256:approved",
    payer: payerParty,
    payee: shopParty,
    amount: "0.01",
    currency: "USD",
    account,
    instalment: 1,
    invoice: invoice.id,
    onceKey: paymentOnceKey("sha-256:approved", 1),
    validUntil: at(failure === "long window" ? 61 : 55),
  });
  return {
    suite,
    orders,
    reserve,
    admit,
    id: facts.id,
    order: () => suite.order({ facts, digest: paymentDigest(facts) }, { party: payerParty }),
  };
}

it.each([
  "future start",
  "long window",
  "correlation limit",
  "admit",
] as const)("does not reserve an order after pre-sign rejection (%s)", async (failure) => {
  const f = await fixture(failure);
  await expect(f.order()).rejects.toBeDefined();
  if (failure === "admit")
    expect(f.admit).toHaveBeenCalledWith("urn:test:payer", "payment", expect.anything());
  expect(f.reserve).not.toHaveBeenCalled();
  expect(await f.suite.reconcileResource(f.id)).toEqual({ state: "unaccepted" });
});

it("exposes a reserved-unsigned state when signing cannot be persisted and refuses a retry", async () => {
  const f = await fixture();
  const save = vi.spyOn(f.orders, "saveSigned").mockRejectedValueOnce(new Error("Storage failed"));
  await expect(f.order()).rejects.toThrow("Storage failed");
  expect(await f.suite.reconcileResource(f.id)).toEqual({ state: "reserved-unsigned" });
  await expect(f.order()).rejects.toThrow("reserved-unsigned");
  expect(save).toHaveBeenCalledOnce();
});

it.each([
  "once-key",
  "instalment",
] as const)("reserves the order and %s atomically across payer instances", async (collision) => {
  const transaction = transactionalRecords();
  const first = new IndexedDbShopOrderStore(transaction);
  const second = new IndexedDbShopOrderStore(transaction);
  const reservation: ShopOrderReservation = {
    orderId: "urn:test:one",
    agreement: "urn:test:agreement",
    onceKey: "one",
    instalment: 1,
    approval: "approved",
  };
  const competing = {
    ...reservation,
    orderId: "urn:test:two",
    onceKey: collision === "once-key" ? reservation.onceKey : "two",
    instalment: collision === "instalment" ? reservation.instalment : 2,
  };
  expect(await Promise.all([first.reserve(reservation), second.reserve(competing)])).toEqual([
    "reserved",
    "conflict",
  ]);
  expect(await second.get(reservation.orderId)).toMatchObject({ reservation, revision: 0 });
  expect(await second.get(competing.orderId)).toBeUndefined();
  expect(await second.reserve(reservation)).toBe("existing");
});
