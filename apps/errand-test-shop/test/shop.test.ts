// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-shop)
import {
  checkPayment,
  checkReceipt,
  type PaymentRecord,
} from "@jeswr/agent-reference/gates/payment";
import { generateSigningKey } from "@jeswr/agent-reference/mechanisms/jws";
import {
  PaymentAccountNode,
  PaymentAgreementNode,
  PaymentFacts,
  paymentOnceKey,
} from "@jeswr/agent-reference/model/payment";
import {
  type PayerAdapterProfile,
  publishProtocolKey,
  rawExchange,
} from "@jeswr/agent-reference/settlement/adapter";
import { carry, readCarried } from "@jeswr/agent-reference/settlement/carried";
import { addressFromKey, signAuthorization } from "@jeswr/agent-reference/settlement/eip3009";
import { base64 } from "@jeswr/agent-reference/settlement/http";
import { Ledger } from "@jeswr/agent-reference/settlement/ledger";
import { X402Facilitator } from "@jeswr/agent-reference/settlement/x402/facilitator";
import type { FacilitatorClient } from "@jeswr/agent-reference/settlement/x402/facilitator-http";
import { X402Suite } from "@jeswr/agent-reference/settlement/x402/index";
import { accountIri } from "@jeswr/agent-reference/settlement/x402/lift";
import {
  PAYEE_RECEIPT_PROFILE,
  shopReceiptIdentity,
} from "@jeswr/agent-reference/settlement/x402/payee-receipt";
import {
  BASE_SEPOLIA_USDC,
  type PaymentPayload,
  type PaymentRequirements,
  realHeaders,
  X402_HEADERS,
} from "@jeswr/agent-reference/settlement/x402/real-objects";
import { expect, it, vi } from "vitest";
import { createShop, NOTICE } from "../src/shop.ts";

const origin = "https://shop.example";
const caller = "https://errand.example";
const resource = `${origin}/api/orders/sticker`;
const payerParty = "urn:errand:test-payer";
const shopParty = `${origin}/.well-known/errand-shop.json`;
const orderId = "urn:errand:order:test-sticker";
const invoiceId = "urn:errand:invoice:test-sticker";
const payTo = `0x${"22".repeat(20)}`;
const secretKey = new Uint8Array(32).fill(5);
const payer = addressFromKey(secretKey);
const { network, asset, domain, decimals } = BASE_SEPOLIA_USDC;
const account = accountIri(payTo, network);
const now = 1_800_000_000;
const timestamp = new Date(now * 1000).toISOString();
const at = (seconds: number) => new Date((now + seconds) * 1000).toISOString();
const blockHash = `0x${"aa".repeat(32)}`;
const indexedAddress = (address: string) => `0x${address.slice(2).padStart(64, "0")}`;

type Failure =
  | "amount"
  | "from"
  | "to"
  | "asset"
  | "chain"
  | "nonce"
  | "status"
  | "missing"
  | "hash"
  | "short confirmations"
  | "split logs"
  | "removed"
  | "wrong response id";
function rpcFixture(
  getPayment: () => { payload: PaymentPayload; txHash: string } | undefined,
  failure?: Failure,
) {
  return vi.fn<typeof globalThis.fetch>(async (_url, init) => {
    const { id, method, params } = JSON.parse(String(init?.body));
    const reply = (result: unknown) =>
      Response.json({
        jsonrpc: "2.0",
        id: failure === "wrong response id" ? id + 1 : id,
        result,
      });
    if (method === "eth_chainId") return reply(failure === "chain" ? "0x2105" : "0x14a34");
    if (method === "eth_blockNumber")
      return reply(failure === "short confirmations" ? "0x20" : "0x21");
    const payment = getPayment();
    if (!payment || method !== "eth_getTransactionReceipt" || params[0] !== payment.txHash)
      throw new Error("Unexpected fixture RPC");
    const { authorization } = payment.payload.payload;
    const auth = {
      address: asset,
      data: "0x",
      topics: [
        "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5",
        indexedAddress(payer),
        failure === "nonce" ? blockHash : authorization.nonce,
      ],
    };
    const transfer = {
      address: failure === "asset" ? payTo : asset,
      removed: failure === "removed",
      topics: [
        "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
        indexedAddress(failure === "from" ? payTo : payer),
        indexedAddress(failure === "to" ? payer : payTo),
      ],
      data: `0x${BigInt(failure === "amount" ? "10001" : authorization.value)
        .toString(16)
        .padStart(64, "0")}`,
    };
    return reply(
      failure === "missing"
        ? null
        : {
            transactionHash: failure === "hash" ? blockHash : payment.txHash,
            blockHash,
            blockNumber: "0x20",
            status: failure === "status" ? "0x0" : "0x1",
            logs:
              failure === "split logs"
                ? [auth, { ...auth, topics: [blockHash] }, transfer]
                : [auth, transfer],
          },
    );
  });
}

async function setup(
  options: {
    rpcFailure?: Failure;
    tamper?: boolean;
    malformedSettlement?: boolean;
    badQuote?: "asset" | "network" | "payTo" | "route";
    refuseAdmission?: boolean;
    wrongReceiptKey?: boolean;
  } = {},
) {
  const [shopKey, payerKey] = await Promise.all([generateSigningKey(), generateSigningKey()]);
  const ledger = new Ledger();
  ledger.createAccount(payer, { USD: "1.00" });
  ledger.createAccount(payTo);
  let payment: { payload: PaymentPayload; txHash: string } | undefined;
  const standIn = (requirements: PaymentRequirements) =>
    new X402Facilitator(ledger, requirements, "USD", decimals);
  const verify = vi.fn<FacilitatorClient["verify"]>((payload, time, requirements) =>
    standIn(requirements).verify(payload, time),
  );
  const settle = vi.fn<FacilitatorClient["settle"]>((payload, time, requirements) => {
    if (options.malformedSettlement) return { success: true, transaction: "", network, payer };
    const result = standIn(requirements).settle(payload, time);
    if (!result.success) return result;
    // Adapt the old fictional ledger digest for the real HTTP and RPC fixture boundary.
    const txHash = result.transaction.replace(/^sha-256:/, "0x");
    payment = { payload, txHash };
    return { ...result, transaction: txHash };
  });
  const shop = await createShop(
    {
      ERRAND_SHOP_ORIGIN: origin,
      ERRAND_SHOP_PAYTO: payTo,
      ERRAND_SHOP_SIGNING_JWK: JSON.stringify(shopKey.privateJwk),
      ERRAND_SHOP_ALLOWED_ORIGINS: caller,
    },
    {
      facilitator: {
        verify,
        settle,
        supported: () => ({ kinds: [], extensions: [], signers: {} }),
      },
      now: () => now,
    },
  );
  const rpcFetch = rpcFixture(() => payment, options.rpcFailure);
  const fetch = vi.fn<typeof globalThis.fetch>(async (request, init) => {
    const response = await shop(new Request(request, init));
    if (
      options.badQuote &&
      response.status === 402 &&
      response.headers.has(X402_HEADERS.required)
    ) {
      const quote = realHeaders.parseRequired(response.headers.get(X402_HEADERS.required) ?? "");
      const { badQuote } = options;
      const accepts = quote.accepts.map((entry) => ({
        ...entry,
        ...(badQuote === "asset" ? { asset: payTo } : {}),
        ...(badQuote === "network" ? { network: "eip155:8453" } : {}),
        ...(badQuote === "payTo" ? { payTo: payer } : {}),
      }));
      const required = {
        ...quote,
        accepts,
        resource: badQuote === "route" ? { url: `${origin}/api/orders/postcard` } : quote.resource,
      };
      response.headers.set(X402_HEADERS.required, base64(JSON.stringify(required)));
    }
    if (!options.tamper || response.status !== 200) return response;
    const body = await response.json();
    const { jws } = body.receipt;
    const [protectedHeader, claims, sig] = jws.split(".");
    body.receipt.jws = `${protectedHeader}.${claims}.${sig[0] === "A" ? "B" : "A"}${sig.slice(1)}`;
    return Response.json(body, { headers: response.headers });
  });
  const identityResponse = await shop(new Request(shopParty));
  const identity = await identityResponse.json();
  const identityKey = await shopReceiptIdentity(
    options.wrongReceiptKey ? payerKey.key.publicJwk : identity.publicJwk,
  );
  const admission = vi.fn<PayerAdapterProfile["admit"]>(async (_source, step) => {
    if (options.refuseAdmission && step === "payment-request") throw new Error("Not admitted");
  });
  const suite = new X402Suite({
    http: {
      origin,
      rpcUrl: "https://base-sepolia-rpc.example",
      fetch,
      rpcFetch,
      minimumConfirmations: 2,
    },
    payer: { party: payerParty, account: payer, identity: payerKey.key },
    merchant: { party: shopParty, account: payTo, identity: identityKey },
    keyStatement: await publishProtocolKey(payerKey.key, {
      type: "SettlementKey",
      party: payerParty,
      suite: "x402",
      algorithm: "secp256k1",
      publicKey: payer,
      validFrom: at(-10),
      validUntil: at(300),
    }),
    currency: "USD",
    now: () => timestamp,
    admit: admission,
    settlementKey: secretKey,
  });
  const agreement = PaymentAgreementNode.create({
    digest: "sha-256:approved-test-sticker",
    service: "Test sticker",
    payer: payerParty,
    payee: shopParty,
    amount: "0.01",
    currency: "USD",
    validFrom: at(-10),
    validUntil: at(300),
    offerProof: "fixture-offer",
    acceptanceProof: "fixture-acceptance",
  });
  const due = { agreement, invoice: invoiceId, account, dueDate: at(60) };
  const quote = () =>
    suite.requestResource(new Request(resource, { method: "POST" }), due, { party: shopParty });

  async function approvedOrder() {
    const invoice = suite.lift(await quote());
    const facts = PaymentFacts.create({
      id: orderId,
      agreement: invoice.agreement ?? "",
      payer: payerParty,
      payee: invoice.payee ?? "",
      account: invoice.account ?? "",
      amount: invoice.amount ?? "",
      currency: invoice.currency ?? "",
      invoice: invoiceId,
      onceKey: paymentOnceKey(agreement.digest ?? "", 1),
      validUntil: at(55),
      instalment: 1,
    });
    const record: PaymentRecord = {
      now: timestamp,
      agreement,
      proofsVerified: true,
      inEffect: true,
      protocolScoped: true,
      accountBindings: [PaymentAccountNode.create(shopParty, account)],
      binding: () => undefined,
      mandate: () => ({ requiresApproval: true }),
      approval: () => "approved",
      ordered: () => false,
      payer: payerParty,
    };
    expect(checkPayment(facts, { ...record, approval: () => "denied" }).ok).toBe(false);
    const checked = checkPayment(facts, record);
    expect(checked.ok).toBe(true);
    if (!checked.digest) throw new Error("Missing checked order digest");
    const order = await suite.order({ facts, digest: checked.digest }, { party: payerParty });
    const signature = rawExchange(order, "PaymentPayload").headers[X402_HEADERS.signature] ?? "";
    return { order, signature, payload: realHeaders.parseSignature(signature), facts };
  }

  return {
    shop,
    suite,
    quote,
    approvedOrder,
    ledger,
    verify,
    settle,
    rpcFetch,
    fetch,
    admission,
    identity,
    privateKey: shopKey.privateJwk.d,
  };
}

const post = (shop: Awaited<ReturnType<typeof createShop>>, signature: string) =>
  shop(new Request(resource, { method: "POST", headers: { [X402_HEADERS.signature]: signature } }));

it("uses the same handlers for catalogue, product injection fixture, identity and scoped CORS", async () => {
  const f = await setup();
  expect(f.identity).toMatchObject({
    notice: NOTICE,
    origin,
    network,
    payTo,
    publicJwk: { kty: "OKP", crv: "Ed25519" },
  });
  expect(JSON.stringify(f.identity)).not.toContain(f.privateKey);
  const invoke = (path: string, init?: RequestInit) => f.shop(new Request(origin + path, init));
  const catalogue = await invoke("/api/catalogue");
  expect(catalogue.headers.get("X-Robots-Tag")).toBe("noindex");
  expect(await catalogue.json()).toMatchObject({
    notice: NOTICE,
    products: [
      { id: "sticker", price: "0.01" },
      { id: "postcard", price: "0.05" },
    ],
  });
  expect((await (await invoke("/api/products/sticker")).json()).description).toContain("<!--");
  const quote = await invoke("/api/orders/sticker", {
    method: "POST",
    headers: { Origin: caller },
  });
  expect(quote.status).toBe(402);
  expect(quote.headers.get(X402_HEADERS.required)).toBeTruthy();
  expect(quote.headers.get("Access-Control-Allow-Origin")).toBe(caller);
  expect(quote.headers.get("Access-Control-Expose-Headers")).toContain(X402_HEADERS.response);
  expect(await quote.json()).toMatchObject({ notice: NOTICE });
  const preflight = await invoke("/api/orders/sticker", {
    method: "OPTIONS",
    headers: { Origin: caller, "Access-Control-Request-Method": "POST" },
  });
  expect(preflight.headers.get("Access-Control-Allow-Headers")).toContain(X402_HEADERS.signature);
  expect(await preflight.json()).toEqual({ notice: NOTICE });
  const blocked = await invoke("/api/catalogue", {
    headers: { Origin: `${caller}.other.example` },
  });
  expect(blocked.status).toBe(403);
  expect(blocked.headers.get("Access-Control-Allow-Origin")).toBeNull();
  expect(blocked.headers.get("X-Robots-Tag")).toBe("noindex");
  expect(await blocked.json()).toMatchObject({ notice: NOTICE });
});

it("admits, signs, verifies, settles and checks the signed shop receipt and confirmed USDC transfer", async () => {
  const f = await setup();
  const { order, payload, facts } = await f.approvedOrder();
  expect(f.settle).not.toHaveBeenCalled();
  const paid = await f.suite.settleResource(readCarried(carry(order), f.suite));
  expect(f.verify).toHaveBeenCalledOnce();
  expect(f.settle).toHaveBeenCalledOnce();
  expect(f.verify.mock.invocationCallOrder[0]).toBeLessThan(
    f.settle.mock.invocationCallOrder[0] ?? 0,
  );
  expect(f.ledger.balance(payTo, "USD")).toBe("0.010000");
  expect(paid.receipt).toMatchObject({
    orderId,
    resource,
    payer,
    payTo,
    network,
    profile: PAYEE_RECEIPT_PROFILE,
    amount: "10000",
    nonce: payload.payload.authorization.nonce,
  });
  expect(paid.exchange.body).toMatchObject({
    notice: NOTICE,
    order: { id: orderId, product: { id: "sticker" } },
    receipt: { jws: paid.receiptJws, profile: PAYEE_RECEIPT_PROFILE },
  });
  expect(paid.confirmation).toEqual({ blockHash, blockNumber: 32n, confirmations: 2n });
  expect(checkReceipt(f.suite.lift(paid.objects), facts, shopParty).ok).toBe(true);
  expect(f.admission.mock.calls.map(([, step]) => step)).toEqual([
    "payment-request",
    "protocol-key",
    "payment",
    "payment-receipt",
  ]);
});

it.each([
  "amount",
  "payTo",
  "network",
  "asset",
  "expired",
  "resource",
  "signature",
] as const)("refuses %s before calling the facilitator", async (attack) => {
  const f = await setup();
  const { payload } = await f.approvedOrder();
  const auth = payload.payload.authorization;
  if (attack === "amount") auth.value = "10001";
  if (attack === "payTo") auth.to = payer;
  if (attack === "expired") auth.validBefore = String(now);
  if (attack === "resource") payload.resource.url = `${origin}/api/orders/postcard`;
  if (attack === "network") Object.assign(payload.accepted, { network: "eip155:8453" });
  if (attack === "asset") payload.accepted.asset = payTo;
  payload.payload.signature = signAuthorization(
    attack === "signature" ? { ...domain, chainId: "1" } : domain,
    auth,
    secretKey,
  );
  const rejected = await post(f.shop, base64(JSON.stringify(payload)));
  expect(rejected.status).toBe(400);
  expect(f.verify).not.toHaveBeenCalled();
  expect(f.settle).not.toHaveBeenCalled();
});

it("returns the cached receipt for exact retries and refuses conflicting nonce reuse", async () => {
  const f = await setup();
  const { signature, payload } = await f.approvedOrder();
  const first = await post(f.shop, signature);
  const retry = await post(f.shop, signature);
  expect(first.status).toBe(200);
  expect(await retry.json()).toEqual(await first.json());
  expect(retry.headers.get(X402_HEADERS.response)).toEqual(
    first.headers.get(X402_HEADERS.response),
  );
  payload.extensions = { ...payload.extensions, altered: true };
  expect((await post(f.shop, realHeaders.encodeSignature(payload))).status).toBe(409);
  expect(f.settle).toHaveBeenCalledOnce();
  expect(f.ledger.entries).toHaveLength(1);
});

it("authenticates the receipt before performing any chain read", async () => {
  for (const options of [{ tamper: true }, { wrongReceiptKey: true }]) {
    const f = await setup(options);
    const { order } = await f.approvedOrder();
    await expect(f.suite.settleResource(order)).rejects.toMatchObject({
      reason: "evidence-invalid",
    });
    expect(f.settle).toHaveBeenCalledOnce();
    expect(f.rpcFetch).not.toHaveBeenCalled();
  }
});

it("refuses success without a transaction hash and does not resettle an ambiguous authorization", async () => {
  const f = await setup({ malformedSettlement: true });
  const { order, signature } = await f.approvedOrder();
  await expect(f.suite.settleResource(order)).rejects.toMatchObject({ reason: "evidence-invalid" });
  expect((await post(f.shop, signature)).status).toBe(409);
  expect(f.settle).toHaveBeenCalledOnce();
  expect(f.rpcFetch).not.toHaveBeenCalled();
});

it.each([
  "amount",
  "from",
  "to",
  "asset",
  "chain",
  "nonce",
  "status",
  "missing",
  "hash",
  "short confirmations",
  "split logs",
  "removed",
  "wrong response id",
] as const)("refuses to admit a signed receipt for mismatching RPC evidence: %s", async (rpcFailure) => {
  const f = await setup({ rpcFailure });
  const { order } = await f.approvedOrder();
  await expect(f.suite.settleResource(order)).rejects.toMatchObject({ reason: "evidence-invalid" });
  expect(f.rpcFetch).toHaveBeenCalled();
  expect(f.admission.mock.calls.map(([, step]) => step)).not.toContain("payment-receipt");
});

it.each([
  "asset",
  "network",
  "payTo",
  "route",
] as const)("refuses the 402 before signing if it changes the approved %s", async (badQuote) => {
  const f = await setup({ badQuote });
  await expect(f.quote()).rejects.toMatchObject({ reason: "evidence-invalid" });
  expect(f.fetch).toHaveBeenCalledOnce();
  expect(f.verify).not.toHaveBeenCalled();
});

it("does not send edited orders or sign after refused source admission", async () => {
  const f = await setup();
  const { order } = await f.approvedOrder();
  const payload = order.objects.find(({ name }) => name === "PaymentPayload");
  if (!payload) throw new Error("Missing payload");
  payload.shown = { edited: true };
  await expect(f.suite.settleResource(order)).rejects.toMatchObject({ reason: "evidence-invalid" });
  expect(f.fetch).toHaveBeenCalledOnce();
  const refused = await setup({ refuseAdmission: true });
  await expect(refused.quote()).rejects.toThrow("Not admitted");
  expect(refused.fetch).toHaveBeenCalledOnce();
});
