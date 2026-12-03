// AUTHORED-BY Codex GPT-6
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { bytesToHex, randomBytes } from "@noble/hashes/utils.js";
import { digestOf } from "../../core/canonical.js";
import type { PublicKeyRecord } from "../../mechanisms/jws.js";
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
import {
  CONFIRMATION_DEPTHS,
  OnchainEvidenceError,
  type TransferConfirmation,
  type TransferReconciliation,
} from "./onchain.js";
import {
  ANSWERABLE_ORDER_HEADER,
  signOrderMessage,
  validateOrderMessage,
  verifyOrderMessage,
} from "./order-message.js";
import type {
  AdmittedShopReceipt,
  ShopOrderAcceptance,
  ShopOrderRecord,
  ShopOrderStore,
  StoredShopOrder,
  StoredShopReceipt,
} from "./order-store.js";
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
  type FinalizedUnusedBlock,
  OnchainEvidenceError,
  reconcileTransferOnChain,
} from "./onchain.js";
export { ANSWERABLE_ORDER_HEADER } from "./order-message.js";
export {
  type AdmittedShopReceipt,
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
  PAYEE_RECEIPT_PROFILE_VERSION,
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
type SignedShopOrder = ShopOrderRecord & { order: StoredShopOrder };
type AcceptedShopPayment = ShopPaymentResult & { objects: ProtocolObjects };

export type ShopResourceState =
  | { state: "unaccepted" | "reserved-unsigned" | "pending" | "expired-pending" }
  | ShopOrderAcceptance
  | (Omit<ShopOrderAcceptance, "state"> & { state: "reconciliation-required" })
  | Extract<TransferReconciliation, { state: "finalized-unused" }>
  | { state: "settled-without-receipt"; txHash: string };

/** Generate a wallet key for the Base Sepolia payer using the existing secp256k1 provider. */
export const newTestnetWalletKey = () => secp256k1.utils.randomSecretKey();

function shopReceiptPolicy(minimumConfirmations: number, { alg, kid, publicJwk }: PublicKeyRecord) {
  return digestOf([minimumConfirmations, alg, kid, publicJwk]);
}

/** Recover an older order's confirmation depth from its policy commitment and shop identity. */
export function storedShopConfirmationDepth(policy: string, identity: PublicKeyRecord) {
  return CONFIRMATION_DEPTHS.find((depth) => shopReceiptPolicy(depth, identity) === policy);
}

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
      this.receiptPolicy = shopReceiptPolicy(
        profile.http.minimumConfirmations,
        profile.merchant.identity,
      );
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
        return invalid("no-agreement");
      const currency = this.profile.currency;
      const decimals = this.profile.decimals;
      const agreed = due.amount ?? requireValue(due.agreement.duty?.constraint?.amount);
      let units: string;
      try {
        units = convertX402Amount({ amount: agreed, currency }, decimals).units;
      } catch {
        return invalid("amount-differs");
      }
      if (units !== request.amount) return invalid("amount-differs");
      const amount = convertX402Amount({ units: request.amount, currency }, decimals);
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
      if (error instanceof SettlementError && error.protocolCode) throw error;
      return invalid("no-agreement");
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
    const existing = await store.get(facts.id);
    let objects: ProtocolObjects;
    if (existing) {
      if (digestOf(existing.reservation) !== digestOf(reservation))
        return invalid("order-conflict");
      if (!existing.order) throw new SettlementError("pending", "reserved-unsigned");
      objects = bundle(this.id, existing.order.objects.objects);
    } else {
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
      const checkWindow = () => {
        const now = seconds(this.profile);
        if (
          !Number.isFinite(notBefore) ||
          Number(authorization.validAfter) >= now ||
          before <= now ||
          before - now > http.requirements.maxTimeoutSeconds
        )
          return invalid("authorization-window");
        return now;
      };
      checkWindow();
      const claims = {
        method: method === "GET" ? ("GET" as const) : ("POST" as const),
        resource,
        orderId: facts.id,
        payer: facts.payer,
        configuration: requireValue(this.receiptPolicy),
        agreement,
        termsDigest: facts.agreement,
        network: http.requirements.network,
        asset: http.requirements.asset,
        authorizer: authorization.from,
        nonce: authorization.nonce,
      };
      validateOrderMessage(claims);
      const unsigned = {
        x402Version: 2 as const,
        accepted: http.requirements,
        resource: http.resource,
        payload: { authorization },
      };
      const exchange = { method, path: transport.path(http.request), body: null };
      const prefix = [...request.objects.objects, keyObject("payer", this.profile.keyStatement)];
      await this.profile.admit(
        this.profile.payer.party,
        "payment",
        bundle(this.id, [
          ...prefix,
          httpObject("PaymentPayload", { ...exchange, headers: {} }, unsigned),
        ]),
      );
      checkedRequest(checked, this.profile, this.requests);
      checkWindow();
      const status = await store.reserve(reservation);
      if (status === "conflict") return invalid("order-conflict");
      if (status !== "reserved") throw new SettlementError("pending");
      const signedAt = checkWindow();
      const payload = {
        ...unsigned,
        payload: {
          authorization,
          signature: signAuthorization(BASE_SEPOLIA_USDC.domain, authorization, this.key),
        },
      };
      objects = bundle(this.id, [
        ...prefix,
        httpObject(
          "PaymentPayload",
          {
            ...exchange,
            headers: {
              [X402_HEADERS.signature]: realHeaders.encodeSignature(payload),
              [ANSWERABLE_ORDER_HEADER]: signOrderMessage(claims, this.key),
            },
          },
          payload,
        ),
      ]);
      await store.saveSigned(facts.id, {
        facts,
        method,
        resource,
        payload,
        objects,
        receiptPolicy: claims.configuration,
        signedAt,
      });
    }
    checkedRequest(checked, this.profile, this.requests);
    return this.store.remember(objects, checked.facts, {
      onceKey: "Host reservation for the approved agreement and instalment",
      validUntil: "PaymentPayload.payload.authorization.validBefore",
      payer: "EIP-712 authorizer and identity-signed SettlementKey",
      agreement: "Signed Answerable order correlation and host approval",
    });
  }

  private checkedShopOrder(record: ShopOrderRecord): SignedShopOrder {
    const order = requireValue(record.order);
    const { from, to } = order.payload.payload.authorization;
    if (
      order.receiptPolicy !== this.receiptPolicy ||
      order.facts.payer !== this.profile.payer.party ||
      order.facts.payee !== this.profile.merchant.party ||
      from.toLowerCase() !== this.profile.payer.account.toLowerCase() ||
      to.toLowerCase() !== this.profile.merchant.account.toLowerCase()
    )
      return invalid();
    requireValue(this.transport).snapshot(new Request(order.resource, { method: order.method }));
    return { ...record, order };
  }

  /** Inspect the original order without sending a payment. */
  async reconcileResource(orderId: string): Promise<ShopResourceState> {
    const store = requireValue(this.httpOrders);
    const transport = requireValue(this.transport);
    const stored = await store.get(orderId);
    if (!stored) return { state: "unaccepted" };
    if (!stored.order) return { state: "reserved-unsigned" };
    let record = this.checkedShopOrder(stored);
    if (record.acceptance) {
      const block = await transport.checkRecordedBlock(record.acceptance.confirmation);
      if (block === "pending") return { state: "pending" };
      if (block === "canonical") {
        const latest = await store.get(orderId);
        return latest?.revision === record.revision ? record.acceptance : { state: "pending" };
      }
      if (!(await store.voidCompletion(orderId, record.revision, this.shopNonceKey(record))))
        return { state: "pending" };
      record = this.checkedShopOrder(requireValue(await store.get(orderId)));
      if (record.acceptance) return { state: "pending" };
    }
    const receipts = record.receipt ? [record.receipt, ...(record.otherReceipts ?? [])] : [];
    for (const receipt of receipts) {
      try {
        const confirmation = await this.confirmShopReceipt(record, receipt);
        if (!(await this.completeShopOrder(record, receipt, confirmation)))
          return { state: "pending" };
        return { state: "completed", txHash: receipt.statement.txHash, confirmation };
      } catch (error) {
        if (
          !(error instanceof SettlementError) ||
          (error.reason !== "pending" && error.protocolCode !== "receipt-mismatch")
        )
          throw error;
      }
    }
    const now = seconds(this.profile);
    const chain = await transport.reconcile(record.order, now);
    if (chain.state === "finalized-unused") return chain;
    if (
      chain.state === "settled" &&
      !receipts.some(({ statement }) => statement.txHash === chain.txHash)
    )
      return { state: "settled-without-receipt", txHash: chain.txHash };
    if (record.orphaned) return { ...record.orphaned, state: "reconciliation-required" };
    return { state: transport.expired(record.order, now) ? "expired-pending" : "pending" };
  }

  /** Ask the shop for the receipt of an already observed transfer. Never mint a new authorization. */
  async recoverResourceReceipt(orderId: string) {
    const state = await this.reconcileResource(orderId);
    if (state.state !== "settled-without-receipt") return state;
    const record = this.checkedShopOrder(
      requireValue(await requireValue(this.httpOrders).get(orderId)),
    );
    const exchange = rawExchange(record.order.objects, "PaymentPayload");
    const transport = requireValue(this.transport);
    if (transport.expired(record.order, seconds(this.profile))) return state;
    try {
      const candidate = await transport.recoverReceipt(
        record.order,
        requireValue(header(exchange.headers, X402_HEADERS.signature)),
        requireValue(header(exchange.headers, ANSWERABLE_ORDER_HEADER)),
        seconds(this.profile),
      );
      await this.receiveShopReceipt(record, candidate);
    } catch {
      // Keep reporting the observed transaction if the shop cannot deliver its receipt yet.
      return state;
    }
    return this.reconcileResource(orderId);
  }

  /** Receive a separate payee statement without resubmitting the authorization. */
  async acceptResourceReceipt(
    orderId: string,
    receiptJws: string,
  ): Promise<AcceptedShopPayment | undefined> {
    try {
      const store = requireValue(this.httpOrders);
      let record = this.checkedShopOrder(requireValue(await store.get(orderId)));
      if (record.acceptance) {
        const state = await this.reconcileResource(orderId);
        if (state.state === "pending") throw new SettlementError("pending");
        record = this.checkedShopOrder(requireValue(await store.get(orderId)));
      }
      const { resource, method } = record.order;
      return await this.receiveShopReceipt(record, {
        receiptJws,
        exchange: {
          method,
          path: requireValue(this.transport).path(new Request(resource, { method })),
          headers: {},
          body: null,
        },
      });
    } catch (error) {
      return protocolFailure(error);
    }
  }

  /** Send only the stored bytes minted by order(), normally called by the outbound gate. */
  async settleResource(order: ProtocolObjects): Promise<AcceptedShopPayment> {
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
        network: payload.accepted.network,
        asset: payload.accepted.asset,
        nonce: auth.nonce,
        authorizer: auth.from,
      });
      const record = this.checkedShopOrder(requireValue(await store.get(orderId)));
      if (digestOf(record.order.objects.objects) !== digestOf(order.objects)) return invalid();

      if (record.acceptance) {
        const current = await this.reconcileResource(orderId);
        if (current.state !== "completed" && current.state !== "unaccepted")
          throw new SettlementError(
            current.state === "reserved-unsigned" ? "pending" : current.state,
          );
        return invalid("receipt-replay");
      }
      if (record.receipt) {
        const confirmation = await this.confirmShopReceipt(record, record.receipt);
        return (
          (await this.completeShopOrder(record, record.receipt, confirmation)) ??
          invalid("receipt-replay")
        );
      }

      const candidate = await transport.requestReceipt(record.order, signature, correlation, () =>
        seconds(this.profile),
      );
      return (await this.receiveShopReceipt(record, candidate)) ?? invalid("receipt-replay");
    } catch (error) {
      return protocolFailure(error);
    }
  }

  private shopNonceKey({ order }: SignedShopOrder): string {
    return authorizationOnceKey(BASE_SEPOLIA_USDC.domain, order.payload.payload.authorization);
  }

  private async confirmShopReceipt(record: SignedShopOrder, receipt: AdmittedShopReceipt) {
    try {
      return await requireValue(this.transport).confirmReceipt(record.order, receipt.statement);
    } catch (error) {
      if (error instanceof OnchainEvidenceError) {
        if (error.reason === "receipt-mismatch") return invalid(error.reason);
        throw new SettlementError(error.reason);
      }
      throw error;
    }
  }

  private shopStatement({ statement, receiptJws }: AdmittedShopReceipt): ProtocolObjects {
    return bundle(this.id, [
      { name: "payee-receipt", form: statement.profile, raw: receiptJws, shown: statement },
    ]);
  }

  private async receiveShopReceipt(record: SignedShopOrder, candidate: StoredShopReceipt) {
    const store = requireValue(this.httpOrders);
    const orderId = record.reservation.orderId;
    let statement: AdmittedShopReceipt["statement"];
    try {
      statement = await requireValue(this.transport).verifyReceipt(
        record.order,
        candidate.receiptJws,
        {
          agreement: record.reservation.agreement,
          identity: this.profile.merchant.identity,
          now: () => seconds(this.profile),
        },
      );
    } catch {
      return invalid("receipt-mismatch");
    }
    const receipt = { ...candidate, statement };
    let confirmation: TransferConfirmation | undefined;
    if (!record.acceptance) {
      try {
        confirmation = await this.confirmShopReceipt(record, receipt);
      } catch (error) {
        if (!(error instanceof SettlementError) || error.reason !== "pending") throw error;
      }
    }

    try {
      await this.profile.admit(
        this.profile.merchant.party,
        "payment-receipt",
        this.shopStatement(receipt),
      );
    } catch {
      if (confirmation) throw new SettledWithoutReceiptError(statement.txHash);
      return invalid();
    }
    if (record.acceptance) {
      if (record.receipt?.receiptJws === receipt.receiptJws) return undefined;
      return invalid("replay-conflict");
    }
    if (!confirmation) {
      try {
        await store.saveReceipt(orderId, receipt);
      } catch {
        throw new SettlementError("pending");
      }
      throw new SettlementError("pending");
    }
    const accepted = await this.completeShopOrder(record, receipt, confirmation);
    if (!accepted) {
      const current = await store.get(orderId);
      if (!current?.acceptance) throw new SettlementError("pending");
      if (current.receipt?.receiptJws !== receipt.receiptJws) return invalid("replay-conflict");
    }
    return accepted;
  }

  private async completeShopOrder(
    record: SignedShopOrder,
    candidate: AdmittedShopReceipt,
    confirmation: TransferConfirmation,
  ): Promise<AcceptedShopPayment | undefined> {
    const { statement: receipt, supportingEvidence, ...delivery } = candidate;
    const { txHash } = receipt;
    try {
      if (
        !(await requireValue(this.httpOrders).accept(
          record.reservation.orderId,
          record.revision,
          this.shopNonceKey(record),
          { txHash, confirmation },
          candidate,
        ))
      )
        return undefined;
    } catch {
      throw new SettledWithoutReceiptError(txHash);
    }

    const admitted = this.shopStatement(candidate);
    const objects = supportingEvidence
      ? bundle(this.id, [
          ...admitted.objects,
          httpObject(
            "SettlementResponse",
            { ...delivery.exchange, body: null },
            supportingEvidence,
          ),
        ])
      : admitted;
    const facts = PaymentFacts.receipt(
      PaymentFacts.create(record.order.facts),
      this.profile.merchant.party,
      txHash,
    );
    this.store.remember(objects, facts, {
      ledgerReference:
        "Payee-signed receipt transaction hash, confirmed against the canonical USDC call and logs",
      provider: "Admitted shop identity key (x402-onchain sketch)",
    });
    return { ...delivery, receipt, supportingEvidence, confirmation, objects };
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
