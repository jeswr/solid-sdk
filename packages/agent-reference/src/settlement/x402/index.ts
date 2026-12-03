// AUTHORED-BY Codex GPT-6
import { bytesToHex, randomBytes } from "@noble/hashes/utils.js";
import { digestOf } from "../../core/canonical.js";
import { PaymentFacts } from "../../model/payment.js";
import {
  type AdapterProfile,
  bundle,
  checkedRequest,
  checkProtocolKey,
  checkProvider,
  httpObject,
  invalid,
  invoiceFacts,
  keyObject,
  LiftStore,
  liftProviderReceipt,
  nonceOf,
  type PayerAdapterProfile,
  protocolFailure,
  type RequestAssociation,
  rawExchange,
  requireValue,
  SettlementError,
  seconds,
  signProviderReceipt,
  snapshotChecked,
  snapshotDue,
  verifySigningHandle,
} from "../adapter.js";
import { addressFromKey, authorizationOnceKey, signAuthorization } from "../eip3009.js";
import { type HttpExchange, header } from "../http.js";
import type {
  AmountDue,
  CheckedPayment,
  PayeeContext,
  PayerContext,
  ProtocolObjects,
  ProviderContext,
  SettlementSuite,
} from "../types.js";
import { requirementsDomain, X402Facilitator } from "./facilitator.js";
import { accountIri, liftOrder, liftReceipt, liftRequest } from "./lift.js";
import {
  convertX402Amount,
  encodePaymentResponse,
  encodePaymentSignature,
  type PaymentPayload,
  type PaymentRequirements,
  paymentRequiredExchange,
  paymentRequirementsSchema,
} from "./objects.js";

import { ANSWERABLE_ORDER_HEADER, signOrderMessage, verifyOrderMessage } from "./order-message.js";
import type { ShopOrderAcceptance, ShopOrderStore } from "./order-store.js";
import {
  SettledWithoutReceiptError,
  ShopHttpTransport,
  type ShopPaymentResult,
  type X402HttpOptions,
} from "./payer-http.js";
import {
  BASE_SEPOLIA_USDC,
  type PaymentResource,
  type PaymentRequirements as RealRequirements,
  realHeaders,
  X402_HEADERS,
} from "./real-objects.js";

export { type FacilitatorClient, HttpFacilitatorClient } from "./facilitator-http.js";
export {
  CONFIRMATION_DEPTHS,
  confirmTransferOnChain,
  OnchainEvidenceError,
  reconcileTransferOnChain,
} from "./onchain.js";
export { ANSWERABLE_ORDER_HEADER } from "./order-message.js";
export {
  InMemoryShopOrderStore,
  type ShopOrderAcceptance,
  type ShopOrderRecord,
  type ShopOrderReservation,
  type ShopOrderStore,
  type StoredShopOrder,
  type StoredShopReceipt,
} from "./order-store.js";
export {
  PAYEE_RECEIPT_PROFILE,
  PAYEE_RECEIPT_PROFILE_IRI,
  shopReceiptIdentity,
  verifyPayeeReceipt,
} from "./payee-receipt.js";
export {
  SettledWithoutReceiptError,
  type ShopPaymentResult,
  type X402HttpOptions,
} from "./payer-http.js";
export { BASE_SEPOLIA_USDC } from "./real-objects.js";

export interface X402Profile extends AdapterProfile {
  requirements: PaymentRequirements;
  /** Held by the outbound gate/host, never a core or a protocol object. */
  settlementKey: Uint8Array;
  keyStatement?: string;
  http?: never;
}
export interface X402HttpProfile extends Omit<PayerAdapterProfile, "decimals"> {
  /** Held by the outbound gate/host. */
  settlementKey: Uint8Array;
  keyStatement?: string;
  http: X402HttpOptions;
}
type X402Request = RequestAssociation<PaymentRequirements> & {
  http?: { request: Request; resource: PaymentResource; requirements: RealRequirements };
};
type X402Order = { facts: PaymentFacts; request: X402Request };

/** Use the lifted invoice ID as the checked payment reference. */
export function x402HttpInvoiceId(
  invoice: string,
  request: Pick<Request, "method" | "url">,
): string {
  return `urn:awp:x402-invoice:${digestOf([invoice, request.method, request.url])}`;
}

export class X402Suite implements SettlementSuite {
  readonly id = "x402";
  private readonly store = new LiftStore(this.id);
  private readonly requests = new Map<string, X402Request>();
  private readonly orders = new Map<string, X402Order>();
  private readonly httpOrders?: ShopOrderStore;
  private readonly receiptPolicy?: string;
  private readonly key: Uint8Array;
  private readonly demo?: { profile: X402Profile; template: PaymentRequirements };
  private readonly transport?: ShopHttpTransport;
  private readonly httpInvoices = new Set<string>();
  private readonly profile: PayerAdapterProfile & { keyStatement?: string };

  constructor(profile: X402Profile | X402HttpProfile) {
    this.key = Uint8Array.from(profile.settlementKey);
    if (profile.http) {
      if (profile.currency !== "USD" && profile.currency !== "USDC") invalid();
      this.transport = new ShopHttpTransport(profile.http);
      this.httpOrders = profile.http.orders;
      const { alg, kid, publicJwk } = profile.merchant.identity;
      this.receiptPolicy = digestOf([profile.http.minimumConfirmations, alg, kid, publicJwk]);
      // Pin the actor, account and public receipt key for the lifetime of this suite.
      const { now, admit, currency, keyStatement, merchant, payer } = profile;
      this.profile = {
        now,
        admit,
        currency,
        keyStatement,
        decimals: BASE_SEPOLIA_USDC.decimals,
        merchant: structuredClone(merchant),
        payer: structuredClone(payer),
      };
    } else {
      const template = paymentRequirementsSchema.parse(profile.requirements);
      if (template.network !== "eip155:84532") invalid();
      this.demo = { profile, template };
      this.profile = profile;
    }
    if (addressFromKey(this.key) !== profile.payer.account.toLowerCase()) invalid();
  }

  async request(due: AmountDue, payee: PayeeContext): Promise<ProtocolObjects> {
    const { template } = requireValue(this.demo);
    due = snapshotDue(due);

    const amount = convertX402Amount(
      {
        amount: due.amount ?? requireValue(due.agreement.duty?.constraint?.amount),
        currency: this.profile.currency,
      },
      this.profile.decimals,
    );
    const required = {
      x402Version: 2 as const,
      resource: { url: "https://valuer.example/valuation-booking" },
      accepts: [{ ...template, amount: amount.units, payTo: this.profile.merchant.account }],
    };
    return this.admitRequest(
      paymentRequiredExchange("GET", "/valuation-booking", required),
      due,
      payee,
    );
  }
  /** Fetch and admit a quote. The host passes the resulting invoice to its payment gates. */
  async requestResource(
    request: Request,
    due: AmountDue,
    payee: PayeeContext,
  ): Promise<ProtocolObjects> {
    const transport = requireValue(this.transport);
    due = snapshotDue(due);
    payee = { ...payee };
    const resource = transport.snapshot(request);
    return this.admitRequest(await transport.quote(resource), due, payee, resource);
  }

  async admitRequest(
    exchange: HttpExchange,
    due: AmountDue,
    payee: PayeeContext,
    resourceRequest?: Request,
  ): Promise<ProtocolObjects> {
    due = snapshotDue(due);
    payee = { ...payee };
    exchange = structuredClone(exchange);

    const resource = this.transport?.snapshot(requireValue(resourceRequest));
    if (resource && this.httpInvoices.has(due.invoice)) return invalid();
    const objects = bundle(this.id, [httpObject("PaymentRequired", exchange, null)]);
    await this.profile.admit(payee.party, "payment-request", objects);
    const received = rawExchange(objects, "PaymentRequired");
    const lifted = resource
      ? this.liftHttpRequest(received, due, payee, resource)
      : {
          ...liftRequest(received, due, payee, this.profile, requireValue(this.demo).template),
          http: undefined,
        };
    const result = bundle(this.id, [httpObject("PaymentRequired", exchange, lifted.required)]);
    // The gate's approval digest includes the lifted invoice ID. Bind it to the actual
    // request so the original approval cannot select a different route after restart.
    if (resource) {
      if (this.httpInvoices.has(due.invoice) || this.requests.has(lifted.facts.id))
        return invalid();
      this.httpInvoices.add(due.invoice);
    }
    this.requests.set(lifted.facts.id, {
      due,
      objects: bundle(this.id, result.objects),
      facts: lifted.facts.snapshot(),
      request: lifted.request,
      http: lifted.http,
    });
    return this.store.remember(result, lifted.facts, {
      amount: "PaymentRequired.accepts[0].amount",
      currency: "profile.currency (asset precision configured)",
      account: "PaymentRequired.accepts[0].payTo",
      payee: "authenticated resource server; P4 account binding",
      agreement: "host request-to-agreement association",
      ...(resource ? { id: "Hash of host invoice ID, request method and URL" } : {}),
    });
  }
  private liftHttpRequest(
    exchange: HttpExchange,
    due: AmountDue,
    payee: PayeeContext,
    resource: Request,
  ) {
    try {
      const transport = requireValue(this.transport);
      const required = realHeaders.parseRequired(
        requireValue(header(exchange.headers, X402_HEADERS.required)),
      );
      const [request] = required.accepts;
      const account = accountIri(request.payTo, request.network);
      if (
        exchange.status !== 402 ||
        exchange.method !== resource.method ||
        exchange.path !== transport.path(resource) ||
        required.resource.url !== resource.url ||
        payee.party !== this.profile.merchant.party ||
        request.payTo.toLowerCase() !== this.profile.merchant.account.toLowerCase() ||
        account !== due.account
      )
        return invalid();
      const amount = convertX402Amount(
        { units: request.amount, currency: this.profile.currency },
        this.profile.decimals,
      );
      return {
        request,
        required,
        facts: invoiceFacts(
          { ...due, invoice: x402HttpInvoiceId(due.invoice, resource) },
          payee.party,
          account,
          amount.amount,
          amount.currency,
        ),
        http: { request: resource, resource: required.resource, requirements: request },
      };
    } catch (error) {
      return protocolFailure(error);
    }
  }

  async order(checked: CheckedPayment, payer: PayerContext): Promise<ProtocolObjects> {
    checked = snapshotChecked(checked);

    if (payer.party !== this.profile.payer.party) return invalid();
    const request: X402Request = checkedRequest(checked, this.profile, this.requests);
    await checkProtocolKey(
      this.profile,
      this.id,
      this.profile.payer,
      "secp256k1",
      this.profile.payer.account.toLowerCase(),
      this.profile.keyStatement,
    );
    const now = seconds(this.profile);
    const before = Math.floor(Date.parse(requireValue(checked.facts.validUntil)) / 1000);
    if (before * 1000 !== Date.parse(requireValue(checked.facts.validUntil))) return invalid();
    if (before <= now || before - now > request.request.maxTimeoutSeconds) return invalid();
    const onceKey = requireValue(checked.facts.onceKey);
    if (request.http) return this.orderResource(checked, request, before);

    const authorization = {
      from: this.profile.payer.account,
      to: request.request.payTo,
      value: request.request.amount,
      validAfter: String(now - 1),
      validBefore: String(before),
      nonce: nonceOf(onceKey),
    };
    const payload: PaymentPayload = {
      x402Version: 2,
      accepted: request.request,
      payload: {
        authorization,
        signature: signAuthorization(requirementsDomain(request.request), authorization, this.key),
      },
    };
    const signature = encodePaymentSignature(payload);
    const exchange = {
      method: "GET",
      path: "/valuation-booking",
      headers: { [X402_HEADERS.signature]: signature },
      body: null,
    };
    const objects = bundle(this.id, [
      ...request.objects.objects,
      keyObject("payer", this.profile.keyStatement),
      httpObject("PaymentPayload", exchange, payload),
    ]);
    await this.profile.admit(payer.party, "payment", objects);
    liftOrder(objects, requireValue(this.demo).profile, request.request);
    checkedRequest(checked, this.profile, this.requests);
    this.orders.set(authorization.nonce, { facts: checked.facts.snapshot(), request });
    return this.store.remember(objects, checked.facts, {
      amount: "PaymentPayload.payload.authorization.value",
      account: "PaymentPayload.payload.authorization.to",
      onceKey: "PaymentPayload.payload.authorization.nonce (SHA-256 of awp:onceKey)",
      validUntil: "PaymentPayload.payload.authorization.validBefore",
      payer: "recovered EIP-712 signer and identity-signed SettlementKey",
      agreement: "host request-to-agreement association",
      payee: "authenticated resource server and P4 account binding",
      currency: "profile.currency",
    });
  }
  private async orderResource(checked: CheckedPayment, request: X402Request, before: number) {
    const store = requireValue(this.httpOrders);
    const transport = requireValue(this.transport);
    const http = requireValue(request.http);
    const { method, url: resource } = http.request;
    const facts = checked.facts.data();
    const agreement = request.due.agreement.id;
    const reservation = {
      orderId: facts.id,
      onceKey: facts.onceKey,
      agreement,
      instalment: facts.instalment,
      approval: digestOf([
        checked.digest,
        method,
        resource,
        http.requirements,
        this.profile.payer.account.toLowerCase(),
        this.receiptPolicy,
      ]),
    };
    if (facts.instalment !== request.due.agreement.instalment) return invalid();
    const status = await store.reserve(reservation);
    if (status === "conflict") return invalid("order-conflict");

    let objects: ProtocolObjects;
    if (status === "existing") {
      const record = await store.get(facts.id);
      if (!record?.order) throw new SettlementError("pending");
      objects = bundle(this.id, record.order.objects.objects);
    } else if (status === "reserved") {
      const notBefore =
        Math.floor(Date.parse(requireValue(request.due.agreement.validFrom)) / 1000) - 30;
      const authorization = {
        from: this.profile.payer.account,
        to: http.requirements.payTo,
        value: http.requirements.amount,
        validAfter: String(Math.max(0, notBefore)),
        validBefore: String(before),
        nonce: `0x${bytesToHex(randomBytes(32))}`,
      };
      const now = seconds(this.profile);
      if (!Number.isFinite(notBefore) || Number(authorization.validAfter) >= now || before <= now)
        return invalid("authorization-window");
      const payload = {
        x402Version: 2 as const,
        accepted: http.requirements,
        resource: http.resource,
        payload: {
          authorization,
          signature: signAuthorization(BASE_SEPOLIA_USDC.domain, authorization, this.key),
        },
      };
      const correlation = signOrderMessage(
        {
          method: method === "GET" ? "GET" : "POST",
          resource,
          orderId: facts.id,
          agreement,
          termsDigest: facts.agreement,
          nonce: authorization.nonce,
        },
        this.key,
      );
      const exchange = {
        method,
        path: transport.path(http.request),
        headers: {
          [X402_HEADERS.signature]: realHeaders.encodeSignature(payload),
          [ANSWERABLE_ORDER_HEADER]: correlation,
        },
        body: null,
      };
      objects = bundle(this.id, [
        ...request.objects.objects,
        keyObject("payer", this.profile.keyStatement),
        httpObject("PaymentPayload", exchange, payload),
      ]);
      await this.profile.admit(this.profile.payer.party, "payment", objects);
      checkedRequest(checked, this.profile, this.requests);
      await store.saveSigned(facts.id, {
        facts,
        method,
        resource,
        payload,
        objects,
        receiptPolicy: requireValue(this.receiptPolicy),
      });
    } else {
      throw new SettlementError("pending");
    }
    checkedRequest(checked, this.profile, this.requests);
    return this.store.remember(objects, checked.facts, {
      onceKey: "Host reservation for the approved agreement and instalment",
      validUntil: "PaymentPayload.payload.authorization.validBefore",
      payer: "EIP-712 authorizer and identity-signed SettlementKey",
      agreement: "Signed Answerable order correlation and host approval",
    });
  }

  /** Recheck an accepted order and persist any invalidation before reporting its state. */
  async reconcileResource(
    orderId: string,
  ): Promise<{ state: "unaccepted" | "pending" } | ShopOrderAcceptance> {
    const store = requireValue(this.httpOrders);
    const accepted = (await store.get(orderId))?.acceptance;
    if (!accepted) return { state: "unaccepted" };
    if (accepted.state === "reconciliation-required") return accepted;
    const block = await requireValue(this.transport).checkRecordedBlock(accepted.confirmation);
    if (block === "pending") return { state: "pending" };
    if (block === "reorged") {
      await store.voidCompletion(orderId);
      return { ...accepted, state: "reconciliation-required" };
    }
    return requireValue((await store.get(orderId))?.acceptance);
  }

  /** Send only the stored bytes minted by order(), normally called by the outbound gate. */
  async settleResource(
    order: ProtocolObjects,
  ): Promise<ShopPaymentResult & { objects: ProtocolObjects }> {
    try {
      const transport = requireValue(this.transport);
      const store = requireValue(this.httpOrders);
      if (order.suite !== this.id) return invalid();
      order = bundle(this.id, order.objects);
      const exchange = rawExchange(order, "PaymentPayload");
      const signature = requireValue(header(exchange.headers, X402_HEADERS.signature));
      const correlation = requireValue(header(exchange.headers, ANSWERABLE_ORDER_HEADER));
      const payload = realHeaders.parseSignature(signature);
      const auth = payload.payload.authorization;
      const { orderId } = verifyOrderMessage(correlation, {
        method: exchange.method,
        resource: payload.resource.url,
        nonce: auth.nonce,
        authorizer: auth.from,
      });
      const record = requireValue(await store.get(orderId));
      const authorized = requireValue(record.order);
      if (
        digestOf(authorized.objects.objects) !== digestOf(order.objects) ||
        authorized.receiptPolicy !== this.receiptPolicy ||
        authorized.facts.payer !== this.profile.payer.party ||
        authorized.facts.payee !== this.profile.merchant.party ||
        authorized.payload.payload.authorization.from.toLowerCase() !==
          this.profile.payer.account.toLowerCase() ||
        authorized.payload.payload.authorization.to.toLowerCase() !==
          this.profile.merchant.account.toLowerCase()
      )
        return invalid();

      if (record.acceptance) {
        const current = await this.reconcileResource(orderId);
        if (current.state === "reconciliation-required" || current.state === "pending")
          throw new SettlementError(current.state);
        return invalid("receipt-replay");
      }

      const stored = rawExchange(authorized.objects, "PaymentPayload");
      const result = await transport.settle(
        authorized,
        requireValue(header(stored.headers, X402_HEADERS.signature)),
        requireValue(header(stored.headers, ANSWERABLE_ORDER_HEADER)),
        {
          agreement: record.reservation.agreement,
          identity: this.profile.merchant.identity,
          now: () => seconds(this.profile),
        },
        record.receipt,
        async (receipt) => store.saveReceipt(orderId, receipt),
      );
      // Keep unsigned facilitator evidence out of host admission, and keep resource data untrusted.
      const { receipt, receiptJws, supportingEvidence } = result;
      const admitted = bundle(this.id, [
        {
          name: "payee-receipt",
          form: receipt.profile,
          raw: receiptJws,
          shown: receipt,
        },
      ]);
      let unseen: boolean;
      try {
        await this.profile.admit(this.profile.merchant.party, "payment-receipt", admitted);
        unseen = await store.accept(
          orderId,
          authorizationOnceKey(BASE_SEPOLIA_USDC.domain, authorized.payload.payload.authorization),
          { txHash: receipt.txHash, confirmation: result.confirmation },
        );
      } catch {
        throw new SettledWithoutReceiptError(receipt.txHash);
      }
      if (!unseen) return invalid("receipt-replay");
      const objects = supportingEvidence
        ? bundle(this.id, [
            ...admitted.objects,
            httpObject(
              "SettlementResponse",
              { ...result.exchange, body: null },
              supportingEvidence,
            ),
          ])
        : admitted;
      const facts = PaymentFacts.receipt(
        PaymentFacts.create(authorized.facts),
        this.profile.merchant.party,
        result.receipt.txHash,
      );
      this.store.remember(objects, facts, {
        ledgerReference:
          "Payee-signed receipt transaction hash, confirmed against the canonical USDC call and logs",
        provider: "Admitted shop identity key (x402-onchain sketch)",
      });
      return { ...result, objects };
    } catch (error) {
      return protocolFailure(error);
    }
  }

  async settle(objects: ProtocolObjects, provider: ProviderContext): Promise<ProtocolObjects> {
    const { profile } = requireValue(this.demo);
    if (objects.suite !== this.id) return invalid();
    objects = bundle(this.id, objects.objects);

    checkProvider(profile, provider);
    await verifySigningHandle(profile.provider.signingKey, profile.provider.identity);
    await profile.admit(profile.payer.party, "payment", objects);
    const requiredObject = rawExchange(objects, "PaymentRequired");
    const request = requireValue(
      [...this.requests.values()].find(
        (r) => digestOf(rawExchange(r.objects, "PaymentRequired")) === digestOf(requiredObject),
      ),
    );
    await checkProtocolKey(
      profile,
      this.id,
      profile.payer,
      "secp256k1",
      profile.payer.account.toLowerCase(),
      profile.keyStatement,
    );
    const { payload } = liftOrder(objects, profile, request.request);
    const authorized = requireValue(this.orders.get(payload.payload.authorization.nonce));
    if (
      authorized.request !== request ||
      payload.payload.authorization.nonce !== nonceOf(requireValue(authorized.facts.onceKey))
    )
      return invalid();
    if (
      Number(payload.payload.authorization.validBefore) * 1000 !==
      Date.parse(requireValue(authorized.facts.validUntil))
    )
      return invalid();
    const facilitator = new X402Facilitator(
      provider.ledger,
      request.request,
      profile.currency,
      profile.decimals,
    );
    const call = { x402Version: 2, paymentPayload: payload, paymentRequirements: request.request };
    await profile.admit(
      profile.merchant.party,
      "payment",
      bundle(this.id, [
        httpObject(
          "/verify request",
          { method: "POST", path: "/verify", headers: {}, body: call },
          call,
        ),
      ]),
    );
    const verify = facilitator.verify(payload, seconds(profile));
    await profile.admit(
      profile.provider.party,
      "payment-receipt",
      bundle(this.id, [
        httpObject(
          "/verify response",
          { method: "POST", path: "/verify", status: 200, headers: {}, body: verify },
          verify,
        ),
      ]),
    );
    if (!verify.isValid)
      return invalid(verify.invalidReason, {
        method: "POST",
        path: "/verify",
        status: 200,
        headers: {},
        body: verify,
      });
    await profile.admit(
      profile.merchant.party,
      "payment",
      bundle(this.id, [
        httpObject(
          "/settle request",
          { method: "POST", path: "/settle", headers: {}, body: call },
          call,
        ),
      ]),
    );
    const receipt = facilitator.settle(payload, seconds(profile));
    await profile.admit(
      profile.provider.party,
      "payment-receipt",
      bundle(this.id, [
        httpObject(
          "/settle response",
          { method: "POST", path: "/settle", status: 200, headers: {}, body: receipt },
          receipt,
        ),
      ]),
    );
    if (!receipt.success) return invalid(receipt.errorReason);
    const exchange = {
      method: "GET",
      path: "/valuation-booking",
      status: 200,
      headers: { "PAYMENT-RESPONSE": encodePaymentResponse(receipt) },
      body: null,
    };
    const protocol = bundle(this.id, [
      httpObject(
        "/verify request",
        { method: "POST", path: "/verify", headers: {}, body: call },
        call,
      ),
      httpObject(
        "/verify response",
        { method: "POST", path: "/verify", status: 200, headers: {}, body: verify },
        verify,
      ),
      httpObject(
        "/settle request",
        { method: "POST", path: "/settle", headers: {}, body: call },
        call,
      ),
      httpObject(
        "/settle response",
        { method: "POST", path: "/settle", status: 200, headers: {}, body: receipt },
        receipt,
      ),
      httpObject("SettlementResponse", exchange, receipt),
    ]);
    const result = bundle(this.id, [
      ...protocol.objects,
      await signProviderReceipt(profile, authorized.facts, receipt.transaction, protocol),
    ]);
    liftReceipt(result, profile, authorized.facts);
    const facts = await liftProviderReceipt(
      profile,
      result,
      authorized.facts,
      protocol,
      receipt.transaction,
    );
    return this.store.remember(result, facts, {
      ledgerReference: "SettlementResponse.transaction",
      provider:
        "payment-receipt.provider (identity-signed facilitator statement; x402 response has no signature)",
      amount: "payment-receipt.payment.amount",
      currency: "payment-receipt.payment.currency",
      payee: "payment-receipt.payment.payee",
      agreement: "payment-receipt.payment.agreement",
      order: "payment-receipt.payment.id",
      status: "SettlementResponse.success",
    });
  }
  restore(objects: ProtocolObjects) {
    return this.store.restore(objects);
  }
  objectsFor(facts: PaymentFacts) {
    return this.store.find(facts);
  }
  lift(objects: ProtocolObjects): PaymentFacts {
    return this.store.lift(objects);
  }
  trace(objects: ProtocolObjects) {
    return this.store.trace(objects);
  }
}
