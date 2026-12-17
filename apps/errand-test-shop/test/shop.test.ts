// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-shop)
import { setImmediate } from "node:timers/promises";
import {
  checkPayment,
  checkReceipt,
  type PaymentRecord,
} from "@jeswr/agent-reference/gates/payment";
import { generateSigningKey, signCompact } from "@jeswr/agent-reference/mechanisms/jws";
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
import * as eip3009 from "@jeswr/agent-reference/settlement/eip3009";
import { base64, decodeBase64url } from "@jeswr/agent-reference/settlement/http";
import { Ledger } from "@jeswr/agent-reference/settlement/ledger";
import { X402Facilitator } from "@jeswr/agent-reference/settlement/x402/facilitator";
import type { FacilitatorClient } from "@jeswr/agent-reference/settlement/x402/facilitator-http";
import {
  ANSWERABLE_ORDER_HEADER,
  confirmTransferOnChain,
  InMemoryShopOrderStore,
  type ShopOrderStore,
  X402Suite,
} from "@jeswr/agent-reference/settlement/x402/index";
import { accountIri } from "@jeswr/agent-reference/settlement/x402/lift";
import * as orderMessage from "@jeswr/agent-reference/settlement/x402/order-message";
import {
  PAYEE_RECEIPT_PROFILE,
  PAYEE_RECEIPT_PROFILE_IRI,
  PAYEE_RECEIPT_PROFILE_VERSION,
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
const samePriceResource = `${origin}/api/orders/sticker-alternative`;
const payerParty = "urn:errand:test-payer";
const shopParty = `${origin}/.well-known/errand-shop.json`;
const orderId = "urn:errand:order:test-sticker";
const invoiceId = "urn:errand:invoice:test-sticker";
const payTo = `0x${"22".repeat(20)}`;
const secretKey = new Uint8Array(32).fill(5);
const payer = eip3009.addressFromKey(secretKey);
const { network, asset, domain, decimals } = BASE_SEPOLIA_USDC;
const account = accountIri(payTo, network);
const now = 1_800_000_000;
const timestamp = new Date(now * 1000).toISOString();
const at = (seconds: number) => new Date((now + seconds) * 1000).toISOString();
const blockHash = `0x${"aa".repeat(32)}`;
const headBlockHash = `0x${"cc".repeat(32)}`;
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
  | "reorg"
  | "short confirmations"
  | "behind inclusion"
  | "split logs"
  | "removed"
  | "wrong response id"
  | "state unavailable"
  | "used without logs"
  | "missing transaction"
  | "wrong transaction block"
  | "wrong transaction hash"
  | "forwarder"
  | "selector"
  | "call from"
  | "call to"
  | "call amount"
  | "call validAfter"
  | "call validBefore"
  | "call nonce"
  | "call signature"
  | "unstable head"
  | "used authorizer"
  | "authorization contract"
  | "at expiry"
  | "before validity";
type Finality = "missing" | "early" | "unused" | "used" | "state unavailable" | "noncanonical";
function rpcFixture(
  getPayment: () => { payload: PaymentPayload; txHash: string } | undefined,
  getFailure: () => Failure | undefined,
  bytesOverload = false,
  getFinality: () => Finality = () => "missing",
) {
  return vi.fn<typeof globalThis.fetch>(async (_url, init) => {
    const failure = getFailure();
    const { id, method, params } = JSON.parse(String(init?.body));
    const reply = (result: unknown) =>
      Response.json({
        jsonrpc: "2.0",
        id: failure === "wrong response id" ? id + 1 : id,
        result,
      });
    if (method === "eth_chainId") return reply(failure === "chain" ? "0x2105" : "0x14a34");
    const payment = getPayment();
    const finality = getFinality();
    const finalHash = `0x${"dd".repeat(32)}`;
    if (method === "eth_getBlockByNumber") {
      if (params[0] === "finalized")
        return reply(
          finality === "missing"
            ? null
            : {
                number: "0x22",
                hash: finality === "noncanonical" ? finalHash : headBlockHash,
                timestamp: `0x${(now + (finality === "early" ? 54 : 55)).toString(16)}`,
              },
        );
      let number = params[0];
      if (number === "latest") {
        number = "0x22";
        if (failure === "short confirmations") number = "0x20";
        if (failure === "behind inclusion") number = "0x1f";
      }
      const replaced =
        (failure === "reorg" && number === "0x20") ||
        (failure === "unstable head" && params[0] === "0x22");
      let blockTime = BigInt(number) >= 32n ? now : 0;
      if ((number === "0x22" && finality !== "missing") || failure === "at expiry") blockTime += 55;
      if (failure === "before validity") blockTime -= 40;
      return reply({
        number,
        hash: replaced ? `0x${"bb".repeat(32)}` : number === "0x22" ? headBlockHash : blockHash,
        timestamp: `0x${blockTime.toString(16)}`,
      });
    }
    if (method === "eth_call") {
      if (failure === "state unavailable") throw new Error("RPC unavailable");
      expect(params[0]).toEqual({
        to: asset,
        data: payment
          ? `0xe94a0102${indexedAddress(payer).slice(2)}${payment.payload.payload.authorization.nonce.slice(2)}`
          : expect.stringMatching(
              new RegExp(`^0xe94a0102${indexedAddress(payer).slice(2)}[0-9a-f]{64}$`),
            ),
      });
      if (typeof params[1] === "object") {
        expect(params[1]).toEqual({
          blockHash: finality === "noncanonical" ? finalHash : headBlockHash,
          requireCanonical: true,
        });
        if (finality === "state unavailable") throw new Error("Historical state unavailable");
        return reply(`0x${(finality === "used" ? "1" : "0").padStart(64, "0")}`);
      }
      expect(params[1]).toBe("latest");
      return reply(`0x${payment ? "1".padStart(64, "0") : "0".repeat(64)}`);
    }
    if (!payment) throw new Error("Unexpected fixture RPC");
    if (
      (method === "eth_getTransactionByHash" || method === "eth_getTransactionReceipt") &&
      params[0] !== payment.txHash
    )
      return reply(null);
    const { authorization, signature } = payment.payload.payload;
    if (method === "eth_getTransactionByHash") {
      expect(params).toEqual([payment.txHash]);
      const word = (value: string | number) => BigInt(value).toString(16).padStart(64, "0");
      const sig = signature.slice(2);
      const initial = [
        indexedAddress(failure === "call from" ? payTo : authorization.from).slice(2),
        indexedAddress(failure === "call to" ? payer : authorization.to).slice(2),
        word(failure === "call amount" ? "10001" : authorization.value),
        word(failure === "call validAfter" ? "0" : authorization.validAfter),
        word(failure === "call validBefore" ? "1" : authorization.validBefore),
        (failure === "call nonce" ? blockHash : authorization.nonce).slice(2),
      ].join("");
      const args = bytesOverload
        ? word(224) + word(65) + sig.padEnd(192, "0")
        : word(`0x${sig.slice(128)}`) +
          (failure === "call signature" ? "0".repeat(64) : sig.slice(0, 64)) +
          sig.slice(64, 128);
      return reply(
        failure === "missing transaction"
          ? null
          : {
              hash: failure === "wrong transaction hash" ? blockHash : payment.txHash,
              to: failure === "forwarder" ? payTo : asset,
              from: payTo,
              blockHash: failure === "wrong transaction block" ? payment.txHash : blockHash,
              blockNumber: "0x20",
              input: `0x${failure === "selector" ? "12345678" : bytesOverload ? "cf092995" : "e3ee160e"}${initial}${args}`,
            },
      );
    }
    const auth = {
      address: failure === "authorization contract" ? payTo : asset,
      data: "0x",
      topics: [
        "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5",
        indexedAddress(failure === "used authorizer" ? payTo : payer),
        failure === "nonce" ? blockHash : authorization.nonce,
      ],
    };
    if (method === "eth_getLogs") {
      expect(params[0]).toMatchObject({ address: asset, topics: auth.topics });
      if (
        failure === "used without logs" ||
        BigInt(params[0].fromBlock) > 32n ||
        BigInt(params[0].toBlock) < 32n
      )
        return reply([]);
      return reply([{ ...auth, transactionHash: payment.txHash }]);
    }
    if (method !== "eth_getTransactionReceipt") throw new Error("Unexpected fixture RPC");
    if (params[0] !== payment.txHash) return reply(null);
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
    lostFacilitatorResponse?: boolean;
    badReceipt?:
      | "network"
      | "termsDigest"
      | "orderId"
      | "payTo"
      | "payer"
      | "resource"
      | "agreement"
      | "amount"
      | "asset"
      | "nonce"
      | "missing iat"
      | "future iat"
      | "expired"
      | "audience"
      | "configuration"
      | "kind"
      | "version"
      | "kid";
    failDelivery?: "timeout" | "502" | "pending" | "unused" | "expired";
    untrustedEvidence?: "absent" | "contradictory" | "malformed";
    facilitatorHint?: "wrong hash" | "pending reply";
    useChainHook?: boolean;
    /** Serve paid retries from a second shop instance with its own nonce store. */
    retryOnNewInstance?: boolean;
    shopDepth?: string;
    bytesOverload?: boolean;
    badQuote?:
      | "asset"
      | "network"
      | "payTo"
      | "route"
      | "scheme"
      | "method"
      | "domain name"
      | "domain version";
    agreementAmount?: string;
    orders?: InMemoryShopOrderStore;
    terms?: string;
    refusePaymentAdmission?: boolean;
    refuseAdmission?: boolean;
    refuseReceiptAdmission?: boolean;
    wrongReceiptKey?: boolean;
  } = {},
) {
  const [shopKey, payerKey] = await Promise.all([generateSigningKey(), generateSigningKey()]);
  const ledger = new Ledger();
  ledger.createAccount(payer, { USD: "1.00" });
  ledger.createAccount(payTo);
  let payment: { payload: PaymentPayload; txHash: string } | undefined;
  let time = now;
  let paidRequests = 0;
  let rpcFailure = options.rpcFailure;
  let finality: Finality = "missing";
  const rpcFetch = rpcFixture(
    () => payment,
    () => rpcFailure,
    options.bytesOverload,
    () => finality,
  );
  const standIn = (requirements: PaymentRequirements) =>
    new X402Facilitator(ledger, requirements, "USD", decimals);
  const verify = vi.fn<FacilitatorClient["verify"]>((payload, time, requirements) =>
    standIn(requirements).verify(payload, time),
  );
  const settle = vi.fn<FacilitatorClient["settle"]>((payload, time, requirements) => {
    const result = standIn(requirements).settle(payload, time);
    if (!result.success) return result;
    // Adapt the old fictional ledger digest for the real HTTP and RPC fixture boundary.
    const txHash = result.transaction.replace(/^sha-256:/, "0x");
    payment = { payload, txHash };
    if (options.lostFacilitatorResponse) throw new Error("Facilitator disconnected after settling");
    if (options.facilitatorHint === "wrong hash") return { ...result, transaction: blockHash };
    if (options.facilitatorHint === "pending reply")
      return {
        success: false,
        network,
        transaction: txHash,
        errorReason: "settlement_pending",
      };
    return { ...result, transaction: txHash };
  });
  const shopInstance = () =>
    createShop(
      {
        ERRAND_SHOP_ORIGIN: origin,
        ERRAND_SHOP_PAYTO: payTo,
        ERRAND_SHOP_SIGNING_JWK: JSON.stringify(shopKey.privateJwk),
        ERRAND_SHOP_ALLOWED_ORIGINS: caller,
        ...(options.useChainHook
          ? {
              ERRAND_SHOP_RPC_URL: "https://base-sepolia-rpc.example",
              ERRAND_SHOP_MIN_CONFIRMATIONS: options.shopDepth ?? "3",
            }
          : {}),
      },
      {
        facilitator: {
          verify,
          settle,
          supported: () => ({ kinds: [], extensions: [], signers: {} }),
        },
        now: () => time,
        rpcFetch,
      },
    );
  const shop = await shopInstance();
  const retryShop = options.retryOnNewInstance ? await shopInstance() : shop;
  const fetch = vi.fn<typeof globalThis.fetch>(async (request, init) => {
    const incoming = new Request(request, init);
    const signed = incoming.headers.has(X402_HEADERS.signature);
    const firstPaid = signed && ++paidRequests === 1;
    if (firstPaid && (options.failDelivery === "unused" || options.failDelivery === "expired")) {
      if (options.failDelivery === "expired") time = now + 55;
      return new Response(null, { status: 502 });
    }
    if (!signed && incoming.url === samePriceResource) {
      const quote = await shop(new Request(resource, { method: "POST" }));
      const required = realHeaders.parseRequired(quote.headers.get(X402_HEADERS.required) ?? "");
      quote.headers.set(
        X402_HEADERS.required,
        realHeaders.encodeRequired({
          ...required,
          resource: { ...required.resource, url: incoming.url },
        }),
      );
      return quote;
    }
    const response = await (signed && !firstPaid ? retryShop : shop)(incoming);
    if (firstPaid && options.failDelivery === "timeout") throw new Error("Disconnected");
    if (firstPaid && options.failDelivery === "502") return new Response(null, { status: 502 });
    if (firstPaid && options.failDelivery === "pending" && payment)
      return new Response(null, {
        status: 402,
        headers: {
          [X402_HEADERS.response]: realHeaders.encodeResponse({
            success: false,
            network,
            transaction: payment.txHash,
            errorReason: "settlement_pending",
          }),
        },
      });
    if (signed && response.status === 200 && options.untrustedEvidence) {
      if (options.untrustedEvidence === "absent") response.headers.delete(X402_HEADERS.response);
      else if (options.untrustedEvidence === "malformed")
        response.headers.set(X402_HEADERS.response, "malformed");
      else
        response.headers.set(
          X402_HEADERS.response,
          realHeaders.encodeResponse({
            success: false,
            errorReason: "invalid_payload",
            network,
            transaction: blockHash,
            payer: payTo,
          }),
        );
    }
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
        ...(badQuote === "scheme" ? { scheme: "upto" } : {}),
        extra: {
          ...entry.extra,
          ...(badQuote === "method" ? { assetTransferMethod: "permit2" } : {}),
          ...(badQuote === "domain name" ? { name: "Another USDC" } : {}),
          ...(badQuote === "domain version" ? { version: "3" } : {}),
        },
      }));
      const required = {
        ...quote,
        accepts,
        resource: badQuote === "route" ? { url: `${origin}/api/orders/postcard` } : quote.resource,
      };
      response.headers.set(X402_HEADERS.required, base64(JSON.stringify(required)));
    }
    if (response.status !== 200 || (!options.tamper && !options.badReceipt)) return response;
    const body = await response.json();
    const { jws } = body.receipt;
    const [protectedHeader, claims, sig] = jws.split(".");
    if (options.tamper) {
      body.receipt.jws = `${protectedHeader}.${claims}.${sig[0] === "A" ? "B" : "A"}${sig.slice(1)}`;
    } else {
      const decoded = JSON.parse(new TextDecoder().decode(decodeBase64url(claims, 65_536)));
      const changes = {
        network: "eip155:8453",
        termsDigest: "sha-256:other",
        orderId: "urn:errand:other-order",
        payTo: payer,
        payer: payTo,
        resource: samePriceResource,
        agreement: "urn:errand:other-agreement",
        amount: "10001",
        asset: payTo,
        nonce: blockHash,
        exp: now,
        audience: shopParty,
        configuration: "sha-256:other-config",
        kind: "deliver",
        version: "0.2",
      };
      const field = options.badReceipt;
      if (field === "missing iat") delete decoded.iat;
      else if (field === "future iat") decoded.iat = now + 31;
      else if (field === "expired") {
        decoded.iat = now - 10;
        decoded.exp = changes.exp;
      } else if (field && field !== "kid") decoded[field] = changes[field];
      const signer = field === "kid" ? { ...shopKey.key, kid: "unpinned" } : shopKey.key;
      body.receipt.jws = await signCompact(signer, "errand-x402-payee-receipt+jws", decoded);
    }
    return Response.json(body, { headers: response.headers });
  });
  const identityResponse = await shop(new Request(shopParty));
  const identity = await identityResponse.json();
  const identityKey = await shopReceiptIdentity(
    options.wrongReceiptKey ? payerKey.key.publicJwk : identity.publicJwk,
  );
  const admission = vi.fn<PayerAdapterProfile["admit"]>(async (_source, step) => {
    if (
      (options.refuseAdmission && step === "payment-request") ||
      (options.refusePaymentAdmission && step === "payment") ||
      (options.refuseReceiptAdmission && step === "payment-receipt")
    )
      throw new Error("Not admitted");
  });
  const orders = options.orders ?? new InMemoryShopOrderStore();
  const keyStatement = await publishProtocolKey(payerKey.key, {
    type: "SettlementKey",
    party: payerParty,
    suite: "x402",
    algorithm: "secp256k1",
    publicKey: payer,
    validFrom: at(-10),
    validUntil: at(300),
  });
  const makeSuite = (minimumConfirmations = 3) =>
    new X402Suite({
      http: {
        origin,
        rpcUrl: "https://base-sepolia-rpc.example",
        fetch,
        rpcFetch,
        minimumConfirmations,
        orders,
      },
      payer: { party: payerParty, account: payer, identity: payerKey.key },
      merchant: { party: shopParty, account: payTo, identity: identityKey },
      keyStatement,
      currency: "USD",
      now: () => at(time - now),
      admit: admission,
      settlementKey: secretKey,
    });
  const suite = makeSuite();
  const agreement = PaymentAgreementNode.create({
    digest: options.terms ?? "sha-256:approved-test-sticker",
    service: "Test sticker",
    payer: payerParty,
    payee: shopParty,
    amount: options.agreementAmount ?? "0.01",
    currency: "USD",
    validFrom: at(-10),
    validUntil: at(300),
    offerProof: "fixture-offer",
    acceptanceProof: "fixture-acceptance",
  });
  const due = { agreement, invoice: invoiceId, account, dueDate: at(60) };
  const quote = (target = suite, url = resource) =>
    target.requestResource(new Request(url, { method: "POST" }), due, { party: shopParty });

  async function approvedOrder(target = suite, url = resource, id = orderId) {
    const invoice = target.lift(await quote(target, url));
    const facts = PaymentFacts.create({
      id,
      agreement: invoice.agreement ?? "",
      payer: payerParty,
      payee: invoice.payee ?? "",
      account: invoice.account ?? "",
      amount: invoice.amount ?? "",
      currency: invoice.currency ?? "",
      invoice: invoice.id,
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
    const order = await target.order({ facts, digest: checked.digest }, { party: payerParty });
    const { headers } = rawExchange(order, "PaymentPayload");
    const signature = headers[X402_HEADERS.signature] ?? "";
    const correlation = headers[ANSWERABLE_ORDER_HEADER] ?? "";
    return {
      order,
      signature,
      correlation,
      payload: realHeaders.parseSignature(signature),
      facts,
      checked,
    };
  }

  return {
    shop,
    suite,
    quote,
    makeSuite,
    orders,
    agreement,
    setRpcFailure: (failure?: Failure) => {
      rpcFailure = failure;
    },
    setFinality: (value: Finality) => {
      finality = value;
    },
    setTransactionHash: (txHash: string) => {
      if (!payment) throw new Error("Missing fixture payment");
      payment.txHash = txHash;
    },
    setTime: (value: number) => {
      time = value;
    },
    approvedOrder,
    ledger,
    verify,
    settle,
    rpcFetch,
    fetch,
    admission,
    identity,
    signReceipt: (claims: unknown) =>
      signCompact(shopKey.key, "errand-x402-payee-receipt+jws", claims),
    privateKey: shopKey.privateJwk.d,
  };
}

const post = (
  shop: Awaited<ReturnType<typeof createShop>>,
  signature: string,
  correlation: string,
) =>
  shop(
    new Request(resource, {
      method: "POST",
      headers: { [X402_HEADERS.signature]: signature, [ANSWERABLE_ORDER_HEADER]: correlation },
    }),
  );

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
  expect(preflight.headers.get("Access-Control-Allow-Headers")).toContain(ANSWERABLE_ORDER_HEADER);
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
  expect(PAYEE_RECEIPT_PROFILE_IRI).toBe(
    "https://answerableagents.org/ns/profile/settlement/x402-onchain",
  );
  expect(PAYEE_RECEIPT_PROFILE_VERSION).toBe("0.1");
  expect(paid.exchange.body).toMatchObject({
    notice: NOTICE,
    order: { id: orderId, product: { id: "sticker" } },
    receipt: { jws: paid.receiptJws, profile: PAYEE_RECEIPT_PROFILE },
  });
  expect(paid.confirmation).toEqual({
    blockHash,
    blockNumber: 32n,
    confirmations: 3n,
    head: { blockNumber: 34n, blockHash: headBlockHash },
  });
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
  const { payload, correlation } = await f.approvedOrder();
  const auth = payload.payload.authorization;
  if (attack === "amount") auth.value = "10001";
  if (attack === "payTo") auth.to = payer;
  if (attack === "expired") auth.validBefore = String(now);
  if (attack === "resource") payload.resource.url = `${origin}/api/orders/postcard`;
  if (attack === "network") Object.assign(payload.accepted, { network: "eip155:8453" });
  if (attack === "asset") payload.accepted.asset = payTo;
  payload.payload.signature = eip3009.signAuthorization(
    attack === "signature" ? { ...domain, chainId: "1" } : domain,
    auth,
    secretKey,
  );
  const rejected = await post(f.shop, base64(JSON.stringify(payload)), correlation);
  expect(rejected.status).toBe(400);
  expect(f.verify).not.toHaveBeenCalled();
  expect(f.settle).not.toHaveBeenCalled();
});

it("returns the cached receipt for exact retries and refuses conflicting nonce reuse", async () => {
  const f = await setup();
  const { signature, correlation, payload } = await f.approvedOrder();
  const first = await post(f.shop, signature, correlation);
  const retry = await post(f.shop, signature, correlation);
  expect(first.status).toBe(200);
  expect(await retry.json()).toEqual(await first.json());
  expect(retry.headers.get(X402_HEADERS.response)).toEqual(
    first.headers.get(X402_HEADERS.response),
  );
  payload.extensions = { ...payload.extensions, altered: true };
  expect((await post(f.shop, realHeaders.encodeSignature(payload), correlation)).status).toBe(409);
  expect(f.settle).toHaveBeenCalledOnce();
  expect(f.ledger.entries).toHaveLength(1);
});

it("rejects a forged or unpinned receipt before a chain lookup", async () => {
  for (const options of [{ tamper: true }, { wrongReceiptKey: true }]) {
    const f = await setup(options);
    const { order } = await f.approvedOrder();
    await expect(f.suite.settleResource(order)).rejects.toMatchObject({
      reason: "evidence-invalid",
      protocolCode: "receipt-mismatch",
    });
    expect(f.rpcFetch).not.toHaveBeenCalled();
    expect(f.settle).toHaveBeenCalledOnce();
    expect(f.admission.mock.calls.map(([, step]) => step)).not.toContain("payment-receipt");
  }
});

it.each([
  "timeout",
  "502",
  "pending",
] as const)("reconciles a %s after the shop settled and does not resend the authorization", async (failDelivery) => {
  const f = await setup({ failDelivery });
  const { order } = await f.approvedOrder();
  const outcome = await f.suite.settleResource(order).catch((error: unknown) => error);
  expect(outcome).toMatchObject({
    reason: "settled-without-receipt",
    txHash: f.ledger.entries[0]?.digest.replace("sha-256:", "0x"),
  });
  expect(f.fetch).toHaveBeenCalledTimes(2);
  expect(f.ledger.entries).toHaveLength(1);
});

it("resends only identical signed bytes if the authorization is unused and unexpired", async () => {
  const f = await setup({ failDelivery: "unused" });
  const { order, signature, correlation } = await f.approvedOrder();
  expect((await f.suite.settleResource(order)).receipt.orderId).toBe(orderId);
  expect(
    f.fetch.mock.calls
      .slice(1)
      .map(([, init]) => new Headers(init?.headers).get(X402_HEADERS.signature)),
  ).toEqual([signature, signature]);
  expect(
    f.fetch.mock.calls
      .slice(1)
      .map(([, init]) => new Headers(init?.headers).get(ANSWERABLE_ORDER_HEADER)),
  ).toEqual([correlation, correlation]);
  expect(f.ledger.entries).toHaveLength(1);
});

it("does not resend an expired authorization even if it is unused", async () => {
  const f = await setup({ failDelivery: "expired" });
  const { order } = await f.approvedOrder();
  await expect(f.suite.settleResource(order)).rejects.toMatchObject({ reason: "expired-pending" });
  expect(f.fetch).toHaveBeenCalledTimes(2);
  expect(f.settle).not.toHaveBeenCalled();
});

it.each([
  "missing",
  "early",
  "used",
  "state unavailable",
  "noncanonical",
] as const)("keeps an expired order reserved when finalized non-use is unproven: %s", async (finality) => {
  const f = await setup();
  await f.approvedOrder();
  f.setTime(now + 55);
  f.setFinality(finality);
  await expect(f.makeSuite().reconcileResource(orderId)).resolves.toEqual({
    state: "expired-pending",
  });
  expect(f.fetch).toHaveBeenCalledOnce();
  expect(f.orders.get(orderId)?.reservation.orderId).toBe(orderId);
});

it("allows another means of settlement only after finalized unused state at the expiry bound", async () => {
  const f = await setup();
  const { order, payload } = await f.approvedOrder();
  f.setFinality("unused");
  f.setTime(now + 55);
  await expect(f.makeSuite().reconcileResource(orderId)).resolves.toEqual({
    state: "finalized-unused",
    finalizedBlock: { blockNumber: 34n, blockHash: headBlockHash, timestamp: BigInt(now + 55) },
  });
  await expect(f.makeSuite().settleResource(order)).rejects.toMatchObject({
    reason: "finalized-unused",
  });
  expect(f.rpcFetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))).toContainEqual(
    expect.objectContaining({
      method: "eth_call",
      params: [
        {
          to: asset,
          data: `0xe94a0102${indexedAddress(payer).slice(2)}${payload.payload.authorization.nonce.slice(2)}`,
        },
        { blockHash: headBlockHash, requireCanonical: true },
      ],
    }),
  );
  expect(f.fetch).toHaveBeenCalledOnce();
  expect(f.orders.get(orderId)?.reservation.orderId).toBe(orderId);
  f.setTime(now);
  await expect(
    f.approvedOrder(f.makeSuite(), resource, "urn:errand:replacement"),
  ).rejects.toMatchObject({
    protocolCode: "order-conflict",
  });
});

it("admits a newly delivered receipt after authorization expiry without submitting a payment", async () => {
  const f = await setup();
  const { signature, correlation } = await f.approvedOrder();
  const delivery = await post(f.shop, signature, correlation);
  expect(delivery.status).toBe(200);
  const { receipt } = await delivery.json();
  f.setTime(now + 60);
  const rebuilt = f.makeSuite();
  await expect(rebuilt.reconcileResource(orderId)).resolves.toMatchObject({
    state: "settled-without-receipt",
  });
  const paid = await rebuilt.acceptResourceReceipt(orderId, receipt.jws);
  expect(paid?.receipt.orderId).toBe(orderId);
  expect(paid?.exchange.status).toBeUndefined();
  const completed = f.orders.get(orderId);
  await expect(rebuilt.acceptResourceReceipt(orderId, receipt.jws)).resolves.toBeUndefined();
  expect(f.orders.get(orderId)).toEqual(completed);
  expect(f.admission.mock.calls.filter(([, step]) => step === "payment-receipt")).toHaveLength(2);
  const different = await f.signReceipt({ ...paid?.receipt, txHash: blockHash });
  await expect(rebuilt.acceptResourceReceipt(orderId, different)).rejects.toMatchObject({
    protocolCode: "replay-conflict",
  });
  expect(f.orders.get(orderId)).toEqual(completed);
  f.admission.mockRejectedValueOnce(new Error("Message expired"));
  await expect(rebuilt.acceptResourceReceipt(orderId, receipt.jws)).rejects.toBeDefined();
  expect(f.fetch).toHaveBeenCalledOnce();
  expect(f.settle).toHaveBeenCalledOnce();
});

it("rebuilds the payer with the same authorization and refuses a receipt already seen by its host", async () => {
  const f = await setup();
  const first = await f.approvedOrder();
  await f.suite.settleResource(first.order);
  f.setTime(now + 15);
  const rebuilt = f.makeSuite();
  const second = await f.approvedOrder(rebuilt);
  expect(second.signature).toEqual(first.signature);
  expect(second.payload.payload).toEqual(first.payload.payload);
  await expect(rebuilt.settleResource(second.order)).rejects.toMatchObject({
    reason: "evidence-invalid",
    protocolCode: "receipt-replay",
  });
  expect(f.ledger.entries).toHaveLength(1);
});

it("pins the first invoice and rejects approved facts used against another resource on rebuild", async () => {
  const f = await setup();
  const first = await f.approvedOrder();
  const other = samePriceResource;
  await expect(f.quote(f.suite, other)).rejects.toMatchObject({ reason: "evidence-invalid" });
  const rebuilt = f.makeSuite();
  const second = rebuilt.lift(await f.quote(rebuilt, other));
  expect(second.id).not.toEqual(first.facts.invoice);
  expect(second.amount).toBe(first.facts.amount);
  await expect(
    rebuilt.order(
      { facts: first.facts, digest: first.checked.digest ?? "" },
      { party: payerParty },
    ),
  ).rejects.toMatchObject({ reason: "evidence-invalid" });
  expect(f.settle).not.toHaveBeenCalled();
});

it.each([
  "absent",
  "contradictory",
  "malformed",
] as const)("accepts signed chain facts independently of %s facilitator evidence", async (untrustedEvidence) => {
  const f = await setup({ untrustedEvidence });
  const { order } = await f.approvedOrder();
  const paid = await f.suite.settleResource(order);
  expect(paid.receipt).toMatchObject({ orderId, payTo, amount: "10000" });
  expect(paid.confirmation.confirmations).toBe(3n);
});

it("gates shop delivery on independent confirmation when configured", async () => {
  const f = await setup({ useChainHook: true, rpcFailure: "reorg" });
  const { signature, correlation } = await f.approvedOrder();
  const response = await post(f.shop, signature, correlation);
  expect(response.status).toBe(402);
  expect(await response.json()).toMatchObject({ error: "settlement_pending" });
  expect(f.rpcFetch).toHaveBeenCalled();
});

it.each([
  "amount",
  "from",
  "to",
  "asset",
  "nonce",
  "status",
  "hash",
  "split logs",
  "removed",
  "forwarder",
  "selector",
  "call from",
  "call to",
  "call amount",
  "call validAfter",
  "call validBefore",
  "call nonce",
  "call signature",
  "wrong transaction hash",
  "used authorizer",
  "authorization contract",
  "at expiry",
  "before validity",
] as const)("refuses to admit a signed receipt for mismatching RPC evidence: %s", async (rpcFailure) => {
  const f = await setup({ rpcFailure });
  const { order } = await f.approvedOrder();
  await expect(f.suite.settleResource(order)).rejects.toMatchObject({
    reason: "evidence-invalid",
    protocolCode: "receipt-mismatch",
  });
  expect(f.rpcFetch).toHaveBeenCalled();
  expect(f.admission.mock.calls.map(([, step]) => step)).not.toContain("payment-receipt");
});

it("refuses a node that answers for a different chain", async () => {
  const f = await setup({ rpcFailure: "chain" });
  const { order } = await f.approvedOrder();
  await expect(f.suite.settleResource(order)).rejects.toMatchObject({
    reason: "source-not-authoritative",
  });
  expect(f.admission.mock.calls.map(([, step]) => step)).not.toContain("payment-receipt");
});

it("requires an authenticated connection to the configured chain node", async () => {
  const f = await setup();
  const approved = await f.approvedOrder();
  await expect(
    confirmTransferOnChain({
      rpcUrl: "http://localhost:8545",
      fetch: f.rpcFetch,
      txHash: blockHash,
      expected: { ...approved.payload.payload, network, asset },
      minimumConfirmations: 3,
    }),
  ).rejects.toMatchObject({ reason: "source-not-authoritative" });
  expect(f.rpcFetch).not.toHaveBeenCalled();
});

it.each([
  "0.02",
  "0.0100001",
])("refuses to lift a quote when the agreed amount is %s", async (agreementAmount) => {
  const f = await setup({ agreementAmount });
  await expect(f.quote()).rejects.toMatchObject({ protocolCode: "amount-differs" });
  expect(f.fetch).toHaveBeenCalledOnce();
  expect(f.orders.get(orderId)).toBeUndefined();
});

it.each([
  "asset",
  "network",
  "payTo",
  "route",
  "scheme",
  "method",
  "domain name",
  "domain version",
] as const)("refuses the 402 before signing if it changes the approved %s", async (badQuote) => {
  const f = await setup({ badQuote });
  await expect(f.quote()).rejects.toMatchObject({
    reason: "evidence-invalid",
    protocolCode: "no-agreement",
  });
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

it.each([
  "short confirmations",
  "missing",
  "missing transaction",
  "wrong transaction block",
  "reorg",
  "wrong response id",
  "unstable head",
] as const)("waits for pending chain evidence: %s", async (rpcFailure) => {
  const f = await setup({ rpcFailure });
  const { order } = await f.approvedOrder();
  await expect(f.suite.settleResource(order)).rejects.toMatchObject({ reason: "pending" });
  expect(f.orders.get(orderId)?.acceptance).toBeUndefined();
  expect(f.admission.mock.calls.map(([, step]) => step)).toContain("payment-receipt");
});

it.each([
  "network",
  "termsDigest",
  "orderId",
  "payTo",
  "payer",
  "resource",
  "agreement",
  "amount",
  "asset",
  "nonce",
  "missing iat",
  "future iat",
  "expired",
  "audience",
  "configuration",
  "kind",
  "version",
  "kid",
] as const)("refuses a real shop signature with an invalid %s receipt claim", async (badReceipt) => {
  const f = await setup({ badReceipt });
  const { order } = await f.approvedOrder();
  await expect(f.suite.settleResource(order)).rejects.toMatchObject({
    reason: "evidence-invalid",
    protocolCode: "receipt-mismatch",
  });
  expect(f.rpcFetch).not.toHaveBeenCalled();
  expect(f.admission.mock.calls.map(([, step]) => step)).not.toContain("payment-receipt");
});

it("refuses to retry after a missing or inconclusive chain state", async () => {
  for (const options of [
    { failDelivery: "unused", rpcFailure: "state unavailable" },
    { failDelivery: "timeout", rpcFailure: "used without logs" },
  ] as const) {
    const f = await setup(options);
    const { order } = await f.approvedOrder();
    await expect(f.suite.settleResource(order)).rejects.toMatchObject({
      reason: "pending",
    });
    expect(f.fetch).toHaveBeenCalledTimes(2);
  }
});

it("recovers a confirmed shop receipt after the facilitator disconnects during settlement", async () => {
  const f = await setup({
    useChainHook: true,
    lostFacilitatorResponse: true,
    rpcFailure: "state unavailable",
  });
  const { signature, correlation, order } = await f.approvedOrder();
  expect((await post(f.shop, signature, correlation)).status).toBe(503);
  f.setRpcFailure();
  const paid = await f.suite.settleResource(order);
  expect(paid.receipt).toMatchObject({ orderId, iat: now });
  expect(paid.supportingEvidence).toBeUndefined();
  expect(f.settle).toHaveBeenCalledOnce();
  expect(f.ledger.entries).toHaveLength(1);
});

it("requires an explicitly valid confirmation depth", async () => {
  const f = await setup();
  for (const depth of [1, 3, 6, 12, 32]) expect(() => f.makeSuite(depth)).not.toThrow();
  for (const depth of [0, -1, 1.5, 2, 5, 33, NaN, Infinity, null as unknown as number]) {
    expect(() => f.makeSuite(depth)).toThrow("Invalid x402 HTTP payer configuration");
  }
});

it("recovers the same release after the payer loses its receipt and restarts", async () => {
  const f = await setup({ failDelivery: "timeout" });
  const first = await f.approvedOrder();
  await expect(f.suite.settleResource(first.order)).rejects.toMatchObject({
    reason: "settled-without-receipt",
  });
  f.setTime(now + 15);
  const rebuilt = f.makeSuite();
  const second = await f.approvedOrder(rebuilt);
  expect(second.signature).toBe(first.signature);
  expect(second.correlation).toBe(first.correlation);
  expect(second.payload.payload.authorization).toEqual(first.payload.payload.authorization);
  expect((await rebuilt.settleResource(second.order)).receipt.orderId).toBe(orderId);
  expect(f.settle).toHaveBeenCalledOnce();
  expect(f.ledger.entries).toHaveLength(1);
});

it("issues the lost receipt when the retry reaches another shop instance", async () => {
  // Review finding M4 on #845: the replay store is per instance on Vercel.
  const f = await setup({ useChainHook: true, failDelivery: "timeout", retryOnNewInstance: true });
  const first = await f.approvedOrder();
  await expect(f.suite.settleResource(first.order)).rejects.toMatchObject({
    reason: "settled-without-receipt",
  });
  f.setTime(now + 15);
  const rebuilt = f.makeSuite();
  const second = await f.approvedOrder(rebuilt);
  expect(second.signature).toBe(first.signature);
  const paid = await rebuilt.settleResource(second.order);
  expect(paid.receipt).toMatchObject({ orderId });
  expect(paid.receipt.txHash).toBe(f.ledger.entries[0]?.digest.replace("sha-256:", "0x"));
  // The second instance confirmed the transfer on chain instead of re-verifying a used nonce.
  expect(f.verify).toHaveBeenCalledOnce();
  expect(f.settle).toHaveBeenCalledOnce();
  expect(f.ledger.entries).toHaveLength(1);
});

it("reports the confirmed debit when receipt admission fails", async () => {
  const f = await setup({ refuseReceiptAdmission: true });
  const { order } = await f.approvedOrder();
  await expect(f.suite.settleResource(order)).rejects.toMatchObject({
    reason: "settled-without-receipt",
    txHash: expect.stringMatching(/^0x[0-9a-f]{64}$/),
  });
  expect(f.settle).toHaveBeenCalledOnce();
});

it("waits for a successful reservation before signing and saves both signatures before returning", async () => {
  const f = await setup();
  let reserved = () => {};
  let resume = () => {};
  const reservationHeld = new Promise<void>((resolve) => {
    reserved = resolve;
  });
  const reservationMayReturn = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const originalReserve = f.orders.reserve.bind(f.orders);
  const originalSaveSigned = f.orders.saveSigned.bind(f.orders);
  const store: ShopOrderStore = f.orders;
  using reserve = vi.spyOn(store, "reserve").mockImplementationOnce(async (record) => {
    const result = originalReserve(record);
    reserved();
    await reservationMayReturn;
    return result;
  });
  using signAuthorization = vi.spyOn(eip3009, "signAuthorization");
  using signOrderMessage = vi.spyOn(orderMessage, "signOrderMessage");
  using saveSigned = vi.spyOn(store, "saveSigned").mockImplementationOnce(async (id, order) => {
    await setImmediate();
    originalSaveSigned(id, order);
  });
  const first = f.approvedOrder();
  try {
    await expect(Promise.race([reservationHeld, first])).resolves.toBeUndefined();
    expect(f.orders.get(orderId)?.reservation).toBeDefined();
    await expect(f.approvedOrder(f.makeSuite())).rejects.toMatchObject({ reason: "pending" });
    await expect(
      f.approvedOrder(f.makeSuite(), resource, "urn:errand:other-order"),
    ).rejects.toMatchObject({
      protocolCode: "order-conflict",
    });
    expect(signAuthorization).not.toHaveBeenCalled();
    expect(signOrderMessage).not.toHaveBeenCalled();
    expect(saveSigned).not.toHaveBeenCalled();
    expect(f.orders.get(orderId)?.order).toBeUndefined();
    resume();
    const approved = await first;
    expect(signAuthorization).toHaveBeenCalledOnce();
    expect(signOrderMessage).toHaveBeenCalledOnce();
    expect(saveSigned).toHaveBeenCalledOnce();
    expect(reserve).toHaveBeenCalledBefore(saveSigned);
    const saved = f.orders.get(orderId)?.order;
    expect(saved?.objects).toEqual(approved.order);
    expect(saved?.payload).toEqual(approved.payload);
    expect(approved.payload.extensions).toBeUndefined();
    const auth = approved.payload.payload.authorization;
    expect(auth.nonce).toMatch(/^0x[0-9a-f]{64}$/);
    expect(eip3009.recoverAuthorization(domain, auth, approved.payload.payload.signature)).toBe(
      payer,
    );
    expect(
      orderMessage.verifyOrderMessage(approved.correlation, {
        method: "POST",
        resource,
        asset,
        network,
        nonce: auth.nonce,
        authorizer: payer,
      }),
    ).toMatchObject({ orderId, agreement: f.agreement.id, termsDigest: f.agreement.digest });
    const independent = await setup();
    const other = await independent.approvedOrder();
    expect(other.payload.payload.authorization.nonce).not.toBe(auth.nonce);
  } finally {
    resume();
    await first.catch(() => undefined);
  }
});

it("leaves the order unreserved when admission fails and reserves it on an admitted retry", async () => {
  const f = await setup({ refusePaymentAdmission: true });
  using reserve = vi.spyOn(f.orders, "reserve");
  using saveSigned = vi.spyOn(f.orders, "saveSigned");
  await expect(f.approvedOrder()).rejects.toThrow("Not admitted");
  expect(reserve).not.toHaveBeenCalled();
  expect(saveSigned).not.toHaveBeenCalled();
  expect(f.orders.get(orderId)).toBeUndefined();
  expect(f.settle).not.toHaveBeenCalled();

  f.admission.mockResolvedValue(undefined);
  const { order } = await f.approvedOrder(f.makeSuite());
  expect(reserve).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ orderId }));
  expect(f.orders.get(orderId)).toMatchObject({
    reservation: { orderId },
    order: { objects: order },
  });
});

it("counts the inclusion block as one and confirms the USDC bytes overload", async () => {
  const f = await setup({ rpcFailure: "short confirmations", bytesOverload: true });
  const suite = f.makeSuite(1);
  const { order } = await f.approvedOrder(suite);
  const paid = await suite.settleResource(order);
  expect(paid.confirmation).toMatchObject({
    confirmations: 1n,
    head: { blockNumber: 32n, blockHash },
  });
});

it("retains a verified pending receipt and confirms it after authorization expiry without sending again", async () => {
  const f = await setup({ rpcFailure: "short confirmations" });
  const { order } = await f.approvedOrder();
  await expect(f.suite.settleResource(order)).rejects.toMatchObject({ reason: "pending" });
  const receipt = f.orders.get(orderId)?.receipt;
  if (!receipt) throw new Error("Missing admitted receipt");
  f.setTime(receipt.statement.exp + 1);
  f.setRpcFailure();
  await expect(f.makeSuite().settleResource(order)).resolves.toMatchObject({
    receipt: { orderId },
  });
  expect(f.fetch).toHaveBeenCalledTimes(2);
  expect(f.settle).toHaveBeenCalledOnce();
});

it("persists reorg invalidation and refuses a fresh authorization for the same instalment", async () => {
  const f = await setup();
  const { order } = await f.approvedOrder();
  const paid = await f.suite.settleResource(order);
  expect(f.orders.get(orderId)?.acceptance).toEqual({
    state: "completed",
    txHash: paid.receipt.txHash,
    confirmation: paid.confirmation,
  });
  f.setRpcFailure("wrong response id");
  await expect(f.suite.reconcileResource(orderId)).resolves.toEqual({ state: "pending" });
  expect(f.orders.get(orderId)?.acceptance?.state).toBe("completed");
  f.setRpcFailure("short confirmations");
  await expect(f.suite.reconcileResource(orderId)).resolves.toEqual({ state: "pending" });
  f.setRpcFailure("behind inclusion");
  await expect(f.suite.reconcileResource(orderId)).resolves.toEqual({ state: "pending" });
  expect(f.orders.get(orderId)?.acceptance?.state).toBe("completed");
  f.setRpcFailure("reorg");
  const rebuilt = f.makeSuite();
  await expect(rebuilt.reconcileResource(orderId)).resolves.toMatchObject({
    state: "reconciliation-required",
  });
  expect(f.orders.get(orderId)?.acceptance).toBeUndefined();
  expect(f.orders.get(orderId)?.receipt?.receiptJws).toBe(paid.receiptJws);
  f.setTime(paid.receipt.exp + 1);
  f.admission.mockRejectedValue(new Error("Original message would now be rejected"));
  f.setRpcFailure("short confirmations");
  await expect(rebuilt.reconcileResource(orderId)).resolves.toMatchObject({
    state: "reconciliation-required",
  });
  f.setRpcFailure();
  await expect(f.makeSuite().reconcileResource(orderId)).resolves.toMatchObject({
    state: "completed",
    txHash: paid.receipt.txHash,
  });
  expect(f.admission.mock.calls.filter(([, step]) => step === "payment-receipt")).toHaveLength(1);
  expect(f.fetch).toHaveBeenCalledTimes(2);
  f.admission.mockResolvedValue(undefined);
  f.setTime(now);
  await expect(
    f.approvedOrder(f.makeSuite(), resource, "urn:errand:replacement"),
  ).rejects.toMatchObject({
    protocolCode: "order-conflict",
  });
  expect(f.fetch).toHaveBeenCalledTimes(3);
  expect(f.settle).toHaveBeenCalledOnce();
});

it("keeps a newly admitted shallow transaction alongside the orphaned receipt", async () => {
  const f = await setup();
  const { order } = await f.approvedOrder();
  const paid = await f.suite.settleResource(order);
  f.setRpcFailure("reorg");
  await expect(f.suite.reconcileResource(orderId)).resolves.toMatchObject({
    state: "reconciliation-required",
  });
  const txHash = `0x${"ee".repeat(32)}`;
  f.setTransactionHash(txHash);
  f.setRpcFailure("short confirmations");
  f.setTime(now + 60);
  const replacement = await f.signReceipt({ ...paid.receipt, txHash });
  await expect(f.makeSuite().acceptResourceReceipt(orderId, replacement)).rejects.toMatchObject({
    reason: "pending",
  });
  expect(f.orders.get(orderId)?.receipt?.receiptJws).toBe(paid.receiptJws);
  f.setRpcFailure();
  f.setTime(paid.receipt.exp + 1);
  await expect(f.makeSuite().reconcileResource(orderId)).resolves.toMatchObject({
    state: "completed",
    txHash,
  });
  expect(f.fetch).toHaveBeenCalledTimes(2);
  expect(f.settle).toHaveBeenCalledOnce();
});

it("keeps the approved confirmation policy when a suite is rebuilt", async () => {
  const f = await setup();
  const { order } = await f.approvedOrder();
  await expect(f.makeSuite(1).settleResource(order)).rejects.toMatchObject({
    reason: "evidence-invalid",
  });
  expect(f.fetch).toHaveBeenCalledOnce();
});

it("atomically accepts only once across concurrent receipt checks", async () => {
  const f = await setup({ rpcFailure: "short confirmations" });
  const { order } = await f.approvedOrder();
  await expect(f.suite.settleResource(order)).rejects.toMatchObject({ reason: "pending" });
  f.setRpcFailure();
  const outcomes = await Promise.allSettled([
    f.suite.settleResource(order),
    f.makeSuite().settleResource(order),
  ]);
  expect(outcomes.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
  expect(outcomes).toContainEqual({
    status: "rejected",
    reason: expect.objectContaining({ protocolCode: "receipt-replay" }),
  });
  expect(f.fetch).toHaveBeenCalledTimes(2);
  expect(f.ledger.entries).toHaveLength(1);
});

it("clears both active acceptance keys together without letting a stale invalidation clear a later completion", async () => {
  const first = await setup();
  const approved = await first.approvedOrder();
  const paid = await first.suite.settleResource(approved.order);
  const active = first.orders.get(orderId);
  const secondId = "urn:errand:separate-instalment";
  const second = await setup({ orders: first.orders, terms: "sha-256:different-agreement" });
  const { order } = await second.approvedOrder(second.suite, resource, secondId);
  expect(order).toBeDefined();
  const auth = approved.payload.payload.authorization;
  const usedKey = eip3009.authorizationOnceKey(domain, auth);
  const evidence = { txHash: paid.receipt.txHash, confirmation: paid.confirmation };
  const receipt = { ...paid, statement: paid.receipt };
  expect(first.orders.accept(secondId, 0, usedKey, evidence, receipt)).toBe(false);
  first.setRpcFailure("reorg");
  await expect(first.suite.reconcileResource(orderId)).resolves.toMatchObject({
    state: "reconciliation-required",
  });
  expect(first.orders.accept(secondId, 0, usedKey, evidence, receipt)).toBe(true);
  const secondActive = first.orders.get(secondId);
  expect(first.orders.voidCompletion(secondId, secondActive?.revision ?? -1, usedKey)).toBe(true);
  first.setRpcFailure();
  await expect(first.makeSuite().reconcileResource(orderId)).resolves.toMatchObject({
    state: "completed",
  });
  expect(first.orders.voidCompletion(orderId, active?.revision ?? -1, usedKey)).toBe(false);
  expect(first.orders.get(orderId)?.acceptance?.state).toBe("completed");
});

it.each([
  "wrong hash",
  "pending reply",
] as const)("uses chain evidence instead of the facilitator's %s when the seller hook is configured", async (facilitatorHint) => {
  const f = await setup({ useChainHook: true, facilitatorHint });
  const { order } = await f.approvedOrder();
  const paid = await f.suite.settleResource(order);
  expect(paid.receipt.txHash).toBe(f.ledger.entries[0]?.digest.replace("sha-256:", "0x"));
  expect(paid.supportingEvidence).toMatchObject(
    facilitatorHint === "wrong hash"
      ? { transaction: blockHash }
      : { success: false, errorReason: "settlement_pending" },
  );
  expect(f.settle).toHaveBeenCalledOnce();
});

it("rejects unsupported depths at the standalone verifier and seller boundaries", async () => {
  const f = await setup();
  const { payload } = await f.approvedOrder();
  await expect(
    confirmTransferOnChain({
      rpcUrl: "https://base-sepolia-rpc.example",
      fetch: f.rpcFetch,
      txHash: blockHash,
      expected: { ...payload.payload, network, asset },
      minimumConfirmations: 2,
    }),
  ).rejects.toThrow("Invalid confirmation depth");
  expect(f.rpcFetch).not.toHaveBeenCalled();
  await expect(setup({ useChainHook: true, shopDepth: "2" })).rejects.toThrow(
    "Invalid Errand test shop configuration",
  );
});

it("rejects with pending without signing or saving when reserve gives no success status", async () => {
  const f = await setup();
  using reserve = vi.spyOn(f.orders, "reserve").mockReturnValueOnce(undefined as never);
  using signAuthorization = vi.spyOn(eip3009, "signAuthorization");
  using signOrderMessage = vi.spyOn(orderMessage, "signOrderMessage");
  using saveSigned = vi.spyOn(f.orders, "saveSigned");
  await expect(f.approvedOrder()).rejects.toMatchObject({ reason: "pending" });
  expect(reserve).toHaveBeenCalledOnce();
  expect(signAuthorization).not.toHaveBeenCalled();
  expect(signOrderMessage).not.toHaveBeenCalled();
  expect(saveSigned).not.toHaveBeenCalled();
  expect(f.orders.get(orderId)).toBeUndefined();
});

it("issues a receipt from chain evidence when no facilitator response is available", async () => {
  const f = await setup({ useChainHook: true, lostFacilitatorResponse: true });
  const { order } = await f.approvedOrder();
  const paid = await f.suite.settleResource(order);
  expect(paid.receipt.txHash).toBe(f.ledger.entries[0]?.digest.replace("sha-256:", "0x"));
  expect(paid.supportingEvidence).toBeUndefined();
  expect(f.settle).toHaveBeenCalledOnce();
});
